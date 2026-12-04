import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  deleteApplication: vi.fn(),
  renameApplication: vi.fn(),
  getPlatformUser: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class DeleteApplicationError extends Error {
    constructor(
      message: string,
      public readonly code:
        | "INVALID_INPUT"
        | "NOT_FOUND"
        | "FORBIDDEN"
        | "CONFIRMATION_MISMATCH",
    ) {
      super(message);
      this.name = "DeleteApplicationError";
    }
  }

  class RenameApplicationError extends Error {
    constructor(
      message: string,
      public readonly code:
        | "INVALID_INPUT"
        | "NOT_FOUND"
        | "FORBIDDEN",
    ) {
      super(message);
      this.name = "RenameApplicationError";
    }
  }

  return {
    deleteApplication: mocks.deleteApplication,
    DeleteApplicationError,
    renameApplication: mocks.renameApplication,
    RenameApplicationError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { DELETE } from "./route";
import { DeleteApplicationError } from "@knock/auth-server";

const URL =
  "http://localhost:3000/api/v1/platform/applications/app_123";

const validBody = {
  confirmationName: "My Application",
};

const deletedApplication = {
  id: "app_123",
  name: "My Application",
  deleted: true,
};

function makeRequest(
  body: string,
  extraHeaders: Record<string, string> = {},
) {
  return new NextRequest(URL, {
    method: "DELETE",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
      ...extraHeaders,
    },
    body,
  });
}

function makeStreamRequest(size: number) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new Uint8Array(size).fill(65));
      controller.close();
    },
  });

  return new NextRequest(URL, {
    method: "DELETE",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
    },
    body: stream,
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1]);
}

const context = {
  params: Promise.resolve({
    applicationId: "app_123",
  }),
};

describe("DELETE /api/v1/platform/applications/[applicationId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    process.env.Knock_DASHBOARD_ORIGIN =
      "http://localhost:3000";

    mocks.getPlatformUser.mockResolvedValue({
      id: "user_123",
    });

    mocks.deleteApplication.mockResolvedValue(deletedApplication);
  });

  it("rejects requests with an invalid origin", async () => {
    const response = await DELETE(
      makeRequest(JSON.stringify(validBody), {
        origin: "https://attacker.example",
      }),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.deleteApplication).not.toHaveBeenCalled();
  });

  it("rejects requests when the dashboard origin is not configured", async () => {
    delete process.env.Knock_DASHBOARD_ORIGIN;

    const response = await DELETE(
      makeRequest(JSON.stringify(validBody)),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await DELETE(
      makeRequest(JSON.stringify(validBody)),
      context,
    );

    expect(response.status).toBe(401);
    expect(mocks.deleteApplication).not.toHaveBeenCalled();
  });

  it("rejects invalid Content-Length headers", async () => {
    const response = await DELETE(
      makeRequest(JSON.stringify(validBody), {
        "content-length": "invalid",
      }),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.deleteApplication).not.toHaveBeenCalled();
  });

  it("rejects declared oversized request bodies", async () => {
    const response = await DELETE(
      makeRequest(JSON.stringify(validBody), {
        "content-length": "16385",
      }),
      context,
    );

    expect(response.status).toBe(413);
    expect(mocks.deleteApplication).not.toHaveBeenCalled();
  });

  it("rejects oversized streamed request bodies", async () => {
    const response = await DELETE(
      makeStreamRequest(16 * 1024 + 1),
      context,
    );

    expect(response.status).toBe(413);
    expect(mocks.deleteApplication).not.toHaveBeenCalled();
  });

  it("rejects requests without a body", async () => {
    const request = new NextRequest(URL, {
      method: "DELETE",
      headers: {
        origin: "http://localhost:3000",
      },
    });

    const response = await DELETE(request, context);

    expect(response.status).toBe(400);
    expect(mocks.deleteApplication).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const response = await DELETE(
      makeRequest("{invalid-json"),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.deleteApplication).not.toHaveBeenCalled();
  });

  it("rejects invalid confirmation names", async () => {
    const response = await DELETE(
      makeRequest(JSON.stringify({
        confirmationName: "A",
      })),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.deleteApplication).not.toHaveBeenCalled();
  });

  it("rejects unexpected request properties", async () => {
    const response = await DELETE(
      makeRequest(JSON.stringify({
        ...validBody,
        userId: "attacker_user",
      })),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.deleteApplication).not.toHaveBeenCalled();
  });

  it("deletes an application and returns 200", async () => {
    const response = await DELETE(
      makeRequest(JSON.stringify(validBody)),
      context,
    );

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      success: true,
      ...deletedApplication,
    });

    expect(mocks.deleteApplication).toHaveBeenCalledWith({
      userId: "user_123",
      applicationId: "app_123",
      confirmationName: "My Application",
    });
  });

  it.each([
    ["INVALID_INPUT", 400],
    ["NOT_FOUND", 404],
    ["FORBIDDEN", 403],
    ["CONFIRMATION_MISMATCH", 409],
  ] as const)(
    "maps service error %s to HTTP %i",
    async (code, expectedStatus) => {
      mocks.deleteApplication.mockRejectedValue(
        new DeleteApplicationError(
          "Application deletion failed.",
          code,
        ),
      );

      const response = await DELETE(
        makeRequest(JSON.stringify(validBody)),
        context,
      );

      expect(response.status).toBe(expectedStatus);
      expect(await response.json()).toEqual({
        error: "Application deletion failed.",
      });
    },
  );

  it("returns a generic 500 response for unexpected errors", async () => {
    mocks.deleteApplication.mockRejectedValue(
      new Error("Sensitive internal database details"),
    );

    const response = await DELETE(
      makeRequest(JSON.stringify(validBody)),
      context,
    );

    expect(response.status).toBe(500);

    const body = await response.json();

    expect(body).toEqual({
      error: "Unable to delete application.",
    });

    expect(JSON.stringify(body)).not.toContain(
      "Sensitive internal database details",
    );
  });

  it("sets no-store headers on successful responses", async () => {
    const response = await DELETE(
      makeRequest(JSON.stringify(validBody)),
      context,
    );

    expect(response.headers.get("cache-control")).toBe(
      "no-store, max-age=0",
    );

    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("sets no-store headers on error responses", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await DELETE(
      makeRequest(JSON.stringify(validBody)),
      context,
    );

    expect(response.headers.get("cache-control")).toBe(
      "no-store, max-age=0",
    );

    expect(response.headers.get("pragma")).toBe("no-cache");
  });
});