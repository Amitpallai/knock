import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { verifyPlatformEmail } from "@knock/auth-server";
import { hasValidPlatformOrigin } from "@/lib/platform-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const schema = z.object({
  token: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
}).strict();

function jsonResponse(body: Record<string, unknown>, status: number) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}

export async function POST(request: NextRequest) {
  try {
    if (!hasValidPlatformOrigin(request)) {
      return jsonResponse({ error: "Request origin is not authorized." }, 403);
    }

    const contentType = (request.headers.get("content-type") ?? "")
      .split(";")[0]?.trim().toLowerCase();

    if (contentType !== "application/json") {
      return jsonResponse({ error: "Use application/json." }, 415);
    }

    const contentLength = request.headers.get("content-length");

    if (contentLength && (!/^\d+$/.test(contentLength) || Number(contentLength) > 4096)) {
      return jsonResponse({ error: "Request body is too large." }, 413);
    }

    if (!request.body) {
      return jsonResponse({ error: "Request body is required." }, 400);
    }

    const reader = request.body.getReader();
    const chunks: Uint8Array[] = [];
    let totalBytes = 0;

    try {
      while (true) {
        const { done, value } = await reader.read();

        if (done) break;

        totalBytes += value.byteLength;

        if (totalBytes > 4096) {
          await reader.cancel();
          return jsonResponse({ error: "Request body is too large." }, 413);
        }

        chunks.push(value);
      }
    } finally {
      reader.releaseLock();
    }

    const bytes = new Uint8Array(totalBytes);
    let offset = 0;

    for (const chunk of chunks) {
      bytes.set(chunk, offset);
      offset += chunk.byteLength;
    }

    let rawBody: string;

    try {
      rawBody = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      return jsonResponse({ error: "Request body must contain valid UTF-8." }, 400);
    }

    let body: unknown;

    try {
      body = JSON.parse(rawBody);
    } catch {
      return jsonResponse({ error: "Invalid JSON request body." }, 400);
    }

    const parsed = schema.safeParse(body);

    if (!parsed.success) {
      return jsonResponse({ error: "A valid verification token is required." }, 400);
    }

    const verified = await verifyPlatformEmail(parsed.data.token);

    if (!verified) {
      return jsonResponse({
        error: "This verification link is invalid, expired, or already used.",
      }, 400);
    }

    return jsonResponse({ message: "Your platform email has been verified." }, 200);
  } catch (error) {
    console.error("[Knock platform email verification]", error);
    return jsonResponse({ error: "Unable to verify your email address." }, 500);
  }
}