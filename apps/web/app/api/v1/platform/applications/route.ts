import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  createApplication,
  CreateApplicationError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 16 * 1024;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

const applicationSchema = z
  .object({
    workspaceId: z.string().trim().min(1).max(128),
    name: z.string().trim().min(2).max(80),
    applicationType: z.enum(["CONSUMER", "B2B"]).optional(),
    signInMethods: z
      .array(z.enum(["password", "email_otp", "magic_link", "google", "github"]))
      .min(1)
      .refine((methods) => new Set(methods).size === methods.length)
      .optional(),
    organizationsEnabled: z.boolean().optional(),
    framework: z.enum(["NEXTJS", "REACT", "NODE", "OTHER"]).optional(),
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

function jsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: NO_STORE_HEADERS,
    },
  );
}

function hasValidOrigin(request: NextRequest) {
  const configuredOrigin =
    process.env.AUTHFORGE_DASHBOARD_ORIGIN ??
    process.env.Knock_DASHBOARD_ORIGIN;
  const origin = request.headers.get("origin");

  if (!configuredOrigin || !origin) {
    return false;
  }

  try {
    return new URL(origin).origin === new URL(configuredOrigin).origin;
  } catch {
    return false;
  }
}

async function readJsonBody(request: NextRequest): Promise<unknown> {
  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new RequestBodyError("Invalid Content-Length header.", 400);
    }

    const declaredLength = Number(contentLength);

    if (!Number.isSafeInteger(declaredLength)) {
      throw new RequestBodyError("Invalid Content-Length header.", 400);
    }

    if (declaredLength > MAX_BODY_BYTES) {
      throw new RequestBodyError("Request body is too large.", 413);
    }
  }

  if (!request.body) {
    throw new RequestBodyError(
      "A JSON request body is required.",
      400,
    );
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

        throw new RequestBodyError(
          "Request body is too large.",
          413,
        );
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
    throw new RequestBodyError(
      "Request body must be valid UTF-8.",
      400,
    );
  }

  try {
    return JSON.parse(text);
  } catch {
    throw new RequestBodyError(
      "Invalid JSON request body.",
      400,
    );
  }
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
    const parsed = applicationSchema.safeParse(body);

    if (!parsed.success) {
      return NextResponse.json(
        {
          error: "Invalid application details.",
          issues: parsed.error.flatten(),
        },
        {
          status: 400,
          headers: NO_STORE_HEADERS,
        },
      );
    }

    const application = await createApplication({
      userId: user.id,
      ...parsed.data,
    });

    return NextResponse.json(
      { application },
      {
        status: 201,
        headers: NO_STORE_HEADERS,
      },
    );
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return jsonError(error.message, error.status);
    }

    if (error instanceof CreateApplicationError) {
      const status =
        error.code === "INVALID_INPUT"
          ? 400
          : error.code === "FORBIDDEN"
            ? 403
            : error.code === "WORKSPACE_NOT_FOUND"
              ? 404
              : 409;

      return jsonError(error.message, status);
    }

    console.error("Platform application creation failed.");

    return jsonError(
      "Unable to create application.",
      500,
    );
  }
}