import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import {
  deleteApplication,
  DeleteApplicationError,
  renameApplication,
  RenameApplicationError,
} from "@knock/auth-server";
import { getPlatformUser } from "@/lib/platform-auth";

export const runtime = "nodejs";

const MAX_BODY_BYTES = 16 * 1024;

const NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

type RouteContext = {
  params: Promise<{ applicationId: string }>;
};

const renameSchema = z
  .object({
    name: z.string().trim().min(2).max(80),
  })
  .strict();

const deleteSchema = z
  .object({
    confirmationName: z.string().trim().min(2).max(80),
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

function hasValidOrigin(request: NextRequest): boolean {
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
  const contentLengthHeader = request.headers.get("content-length");

  if (contentLengthHeader !== null) {
    if (!/^\d+$/.test(contentLengthHeader)) {
      throw new RequestBodyError("Invalid Content-Length header.", 400);
    }

    const contentLength = Number(contentLengthHeader);

    if (!Number.isSafeInteger(contentLength)) {
      throw new RequestBodyError("Invalid Content-Length header.", 400);
    }

    if (contentLength > MAX_BODY_BYTES) {
      throw new RequestBodyError("Request body is too large.", 413);
    }
  }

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

export async function PATCH(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    if (!hasValidOrigin(request)) {
      return jsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();

    if (!user) {
      return jsonError("Authentication required.", 401);
    }

    const body = await readJsonBody(request);
    const parsed = renameSchema.safeParse(body);

    if (!parsed.success) {
      return jsonError("Invalid application name.", 400);
    }

    const { applicationId } = await context.params;

    const application = await renameApplication({
      userId: user.id,
      applicationId,
      name: parsed.data.name,
    });

    return NextResponse.json(
      { application },
      {
        status: 200,
        headers: NO_STORE_HEADERS,
      },
    );
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return jsonError(error.message, error.status);
    }

    if (error instanceof RenameApplicationError) {
      const status =
        error.code === "INVALID_INPUT"
          ? 400
          : error.code === "NOT_FOUND"
            ? 404
            : 403;

      return jsonError(error.message, status);
    }

    console.error("Platform application rename failed.");

    return jsonError("Unable to rename application.", 500);
  }
}

export async function DELETE(
  request: NextRequest,
  context: RouteContext,
) {
  try {
    if (!hasValidOrigin(request)) {
      return jsonError("Invalid request origin.", 403);
    }

    const user = await getPlatformUser();

    if (!user) {
      return jsonError("Authentication required.", 401);
    }

    const body = await readJsonBody(request);
    const parsed = deleteSchema.safeParse(body);

    if (!parsed.success) {
      return jsonError("Invalid application deletion confirmation.", 400);
    }

    const { applicationId } = await context.params;

    const result = await deleteApplication({
      userId: user.id,
      applicationId,
      confirmationName: parsed.data.confirmationName,
    });

    return NextResponse.json(
      { success: true, ...result },
      {
        status: 200,
        headers: NO_STORE_HEADERS,
      },
    );
  } catch (error) {
    if (error instanceof RequestBodyError) {
      return jsonError(error.message, error.status);
    }

    if (error instanceof DeleteApplicationError) {
      const statusByCode = {
        INVALID_INPUT: 400,
        NOT_FOUND: 404,
        FORBIDDEN: 403,
        CONFIRMATION_MISMATCH: 409,
      } as const;

      return jsonError(error.message, statusByCode[error.code]);
    }

    console.error("Platform application deletion failed.");

    return jsonError("Unable to delete application.", 500);
  }
}