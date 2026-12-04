import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  resolvePublicEnvironment,
  PublicEnvironmentResolutionError,
} from "@knock/auth-server";

const MAX_BODY_BYTES = 16 * 1024;

export function securityJson(
  body: Record<string, unknown>,
  status = 200,
): NextResponse {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      Pragma: "no-cache",
    },
  });
}

export async function resolveSecurityEnvironment(
  request: NextRequest,
): Promise<
  | { environmentId: string }
  | { response: NextResponse }
> {
  const origin = request.headers.get("origin");

  if (!origin || origin !== request.nextUrl.origin) {
    return {
      response: securityJson(
        { error: "Cross-origin requests are not allowed." },
        403,
      ),
    };
  }

  try {
    const environment = await resolvePublicEnvironment(origin);
    return { environmentId: environment.environmentId };
  } catch (error) {
    if (error instanceof PublicEnvironmentResolutionError) {
      return {
        response: securityJson(
          { error: "Unable to resolve this application." },
          403,
        ),
      };
    }

    throw error;
  }
}

export async function readSecurityBody<T>(
  request: NextRequest,
  schema: z.ZodType<T>,
): Promise<
  | { data: T }
  | { response: NextResponse }
> {
  const contentType = request.headers.get("content-type") ?? "";
  const mediaType = contentType.split(";")[0]?.trim().toLowerCase();

  if (mediaType !== "application/json") {
    return {
      response: securityJson(
        { error: "Content-Type must be application/json." },
        415,
      ),
    };
  }

  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      return {
        response: securityJson({ error: "Invalid content length." }, 400),
      };
    }

    const size = Number(contentLength);

    if (!Number.isSafeInteger(size)) {
      return {
        response: securityJson({ error: "Invalid content length." }, 400),
      };
    }

    if (size > MAX_BODY_BYTES) {
      return {
        response: securityJson({ error: "Request body is too large." }, 413),
      };
    }
  }

  if (!request.body) {
    return {
      response: securityJson({ error: "Request body is required." }, 400),
    };
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        break;
      }

      if (!value) {
        continue;
      }

      totalBytes += value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel();

        return {
          response: securityJson(
            { error: "Request body is too large." },
            413,
          ),
        };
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
    return {
      response: securityJson({ error: "Invalid request body encoding." }, 400),
    };
  }

  let body: unknown;

  try {
    body = JSON.parse(rawBody);
  } catch {
    return {
      response: securityJson({ error: "Invalid JSON request body." }, 400),
    };
  }

  const parsed = schema.safeParse(body);

  if (!parsed.success) {
    return {
      response: securityJson({ error: "Invalid request body." }, 400),
    };
  }

  return { data: parsed.data };
}

export function safeOAuthReturnTo(value: unknown): string | undefined {
  if (
    typeof value !== "string" ||
    value.length > 4096 ||
    !value.startsWith("/oauth/sign-in?") ||
    value.startsWith("//") ||
    value.includes("\\") ||
    /[\u0000-\u001f\u007f]/.test(value)
  ) {
    return undefined;
  }

  try {
    const parsed = new URL(value, "https://knock.invalid");

    if (
      parsed.origin !== "https://knock.invalid" ||
      parsed.pathname !== "/oauth/sign-in"
    ) {
      return undefined;
    }

    return `${parsed.pathname}${parsed.search}`;
  } catch {
    return undefined;
  }
}