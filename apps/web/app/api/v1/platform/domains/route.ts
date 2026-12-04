import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  createDomain,
  CreateDomainError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 16 * 1024;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

const domainSchema = z
  .object({
    environmentId: z.string().trim().min(1).max(128),
    hostname: z.string().trim().min(1).max(253),
  })
  .strict();

class RequestBodyError extends Error {
  constructor(
    message: string,
    public readonly status: 400 | 413,
  ) {
    super(message);
    this.name = "RequestBodyError";
  }
}

function hasValidOrigin(request: NextRequest): boolean {
  const configuredOrigin =
    process.env.AUTHFORGE_DASHBOARD_ORIGIN ??
    process.env.Knock_DASHBOARD_ORIGIN;
  const requestOrigin = request.headers.get("origin");

  if (!configuredOrigin || !requestOrigin) {
    return false;
  }

  try {
    return new URL(requestOrigin).origin === new URL(configuredOrigin).origin;
  } catch {
    return false;
  }
}

async function readJsonBody(request: NextRequest): Promise<unknown> {
  if (!request.body) {
    throw new RequestBodyError("A JSON request body is required.", 400);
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

      totalBytes += value.byteLength;

      if (totalBytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => undefined);
        throw new RequestBodyError("Request body is too large.", 413);
      }

      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }

  const body = new Uint8Array(totalBytes);
  let offset = 0;

  for (const chunk of chunks) {
    body.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let text: string;

  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    throw new RequestBodyError("Request body must be valid UTF-8.", 400);
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new RequestBodyError("Invalid JSON request body.", 400);
  }
}

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: NO_STORE_HEADERS,
    },
  );
}

export async function POST(request: NextRequest) {
  try {
    if (!hasValidOrigin(request)) {
      return jsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();

    if (!user) {
      return jsonError("Authentication required.", 401);
    }

    const body = await readJsonBody(request);
    const parsed = domainSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid domain information.",
          details: parsed.error.flatten(),
        },
        {
          status: 400,
          headers: NO_STORE_HEADERS,
        },
      );
    }

    const domain = await createDomain({
      userId: user.id,
      environmentId: parsed.data.environmentId,
      hostname: parsed.data.hostname,
    });

    return NextResponse.json(
      {
        success: true,
        domain,
      },
      {
        status: 201,
        headers: NO_STORE_HEADERS,
      },
    );
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return jsonError(error.message, error.status);
    }

    if (error instanceof CreateDomainError) {
      const statusByCode = {
        INVALID_INPUT: 400,
        NOT_FOUND: 404,
        FORBIDDEN: 403,
        ALREADY_EXISTS: 409,
      } as const;

      return jsonError(error.message, statusByCode[error.code]);
    }

    console.error("Domain creation failed.");

    return jsonError("Unable to create domain.", 500);
  }
}