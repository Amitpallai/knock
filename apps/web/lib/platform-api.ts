import { NextRequest, NextResponse } from "next/server";

export const PLATFORM_NO_STORE_HEADERS = {
  "Cache-Control": "no-store, max-age=0",
  Pragma: "no-cache",
};

export function platformJsonError(message: string, status: number) {
  return NextResponse.json(
    { error: message },
    {
      status,
      headers: PLATFORM_NO_STORE_HEADERS,
    },
  );
}

export function hasValidPlatformOrigin(request: NextRequest) {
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

export async function readPlatformJsonBody(
  request: NextRequest,
  maxBytes = 16 * 1024,
): Promise<unknown> {
  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    if (!/^\d+$/.test(contentLength)) {
      throw new Error("INVALID_CONTENT_LENGTH");
    }

    const declaredLength = Number(contentLength);

    if (!Number.isSafeInteger(declaredLength)) {
      throw new Error("INVALID_CONTENT_LENGTH");
    }

    if (declaredLength > maxBytes) {
      throw new Error("BODY_TOO_LARGE");
    }
  }

  if (!request.body) {
    throw new Error("MISSING_BODY");
  }

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalBytes += value.byteLength;

      if (totalBytes > maxBytes) {
        await reader.cancel().catch(() => undefined);
        throw new Error("BODY_TOO_LARGE");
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

  let decoded: string;

  try {
    decoded = new TextDecoder("utf-8", { fatal: true }).decode(body);
  } catch {
    throw new Error("INVALID_UTF8");
  }

  try {
    return JSON.parse(decoded);
  } catch {
    throw new Error("INVALID_JSON");
  }
}

export function platformBodyErrorResponse(error: unknown) {
  if (!(error instanceof Error)) return null;

  if (error.message === "BODY_TOO_LARGE") {
    return platformJsonError("Request body is too large.", 413);
  }

  if (error.message === "MISSING_BODY") {
    return platformJsonError("A JSON request body is required.", 400);
  }

  if (error.message === "INVALID_CONTENT_LENGTH") {
    return platformJsonError("Invalid Content-Length header.", 400);
  }

  if (
    error.message === "INVALID_UTF8" ||
    error.message === "INVALID_JSON"
  ) {
    return platformJsonError("Invalid JSON request body.", 400);
  }

  return null;
}

export function workspaceMemberErrorResponse(error: unknown) {
  if (
    typeof error !== "object" ||
    error === null ||
    !("code" in error)
  ) {
    return null;
  }

  const code = (error as { code?: string }).code;
  const message =
    error instanceof Error ? error.message : "Workspace operation failed.";

  const status =
    code === "INVALID_INPUT"
      ? 400
      : code === "FORBIDDEN" || code === "OWNER_PROTECTED"
        ? 403
        : code === "NOT_FOUND"
          ? 404
          : code === "INVITATION_EXPIRED" ||
              code === "INVITATION_INVALID" ||
              code === "EMAIL_MISMATCH"
            ? 400
            : code === "INVITATION_EXISTS" || code === "ALREADY_MEMBER"
              ? 409
              : null;

  if (status === null) return null;

  return platformJsonError(message, status);
}
