import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  createApplication: vi.fn(),
  getPlatformUser: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class CreateApplicationError extends Error {
    constructor(
      message: string,
      public readonly code:
        | "INVALID_INPUT"
        | "WORKSPACE_NOT_FOUND"
        | "FORBIDDEN"
        | "SLUG_CONFLICT",
    ) {
      super(message);
      this.name = "CreateApplicationError";
    }
  }

  return {
    createApplication: mocks.createApplication,
    CreateApplicationError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import {
  POST,
} from "./route";

import {
  CreateApplicationError,
} from "@knock/auth-server";

const URL = "http://localhost:3000/api/v1/platform/applications";

const validBody = {
  workspaceId: "workspace_123",
  name: "New Application",
};

const application = {
  id: "app_123",
  name: "New Application",
  slug: "new-application",
  workspaceId: "workspace_123",
};

function makeRequest(
  body: string,
  extraHeaders: Record<string, string> = {},
) {
  return new NextRequest(URL, {
    method: "POST",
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
    method: "POST",
    headers: {
      origin: "http://localhost:3000",
      "content-type": "application/json",
    },
    body: stream,
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1]);
}

describe("POST /api/v1/platform/applications", () => {
  beforeEach(() => {
    vi.clearAllMocks();

    process.env.Knock_DASHBOARD_ORIGIN =
      "http://localhost:3000";

    mocks.getPlatformUser.mockResolvedValue({
      id: "user_123",
    });

    mocks.createApplication.mockResolvedValue(application);
  });

  it("rejects requests with an invalid origin", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        origin: "https://attacker.example",
      }),
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it("rejects requests when the dashboard origin is not configured", async () => {
    delete process.env.Knock_DASHBOARD_ORIGIN;

    const response = await POST(
      makeRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await POST(
      makeRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(401);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it("rejects an invalid Content-Length header", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        "content-length": "invalid",
      }),
    );

    expect(response.status).toBe(400);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it("rejects a request exceeding the declared body size limit", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody), {
        "content-length": "16385",
      }),
    );

    expect(response.status).toBe(413);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it("rejects oversized streamed bodies without Content-Length", async () => {
    const response = await POST(makeStreamRequest(16 * 1024 + 1));

    expect(response.status).toBe(413);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it("rejects requests without a body", async () => {
    const request = new NextRequest(URL, {
      method: "POST",
      headers: {
        origin: "http://localhost:3000",
      },
    });

    const response = await POST(request);

    expect(response.status).toBe(400);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it("rejects malformed JSON", async () => {
    const response = await POST(makeRequest("{invalid-json"));

    expect(response.status).toBe(400);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it("rejects invalid application details", async () => {
    const response = await POST(
      makeRequest(
        JSON.stringify({
          workspaceId: "workspace_123",
          name: "A",
        }),
      ),
    );

    expect(response.status).toBe(400);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it("rejects unexpected properties in the request body", async () => {
    const response = await POST(
      makeRequest(
        JSON.stringify({
          ...validBody,
          userId: "attacker_user",
        }),
      ),
    );

    expect(response.status).toBe(400);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });

  it("creates an application and returns 201", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(201);
    expect(await response.json()).toEqual({
      application,
    });

    expect(mocks.createApplication).toHaveBeenCalledWith({
      userId: "user_123",
      workspaceId: "workspace_123",
      name: "New Application",
    });
  });


  it("accepts and forwards custom onboarding settings", async () => {
    const settings = {
      applicationType: "B2B",
      signInMethods: ["email_otp", "google"],
      organizationsEnabled: true,
      framework: "NEXTJS",
    };

    const response = await POST(
      makeRequest(JSON.stringify({
        ...validBody,
        ...settings,
      })),
    );

    expect(response.status).toBe(201);
    expect(mocks.createApplication).toHaveBeenCalledWith({
      userId: "user_123",
      ...validBody,
      ...settings,
    });
  });

  it.each([
    { applicationType: "INVALID" },
    { framework: "INVALID" },
    { organizationsEnabled: "yes" },
    { signInMethods: [] },
    { signInMethods: ["phone"] },
    { signInMethods: ["google", "google"] },
  ])("rejects invalid onboarding settings: %o", async (settings) => {
    const response = await POST(
      makeRequest(JSON.stringify({
        ...validBody,
        ...settings,
      })),
    );

    expect(response.status).toBe(400);
    expect(mocks.createApplication).not.toHaveBeenCalled();
  });
  it.each([
    ["INVALID_INPUT", 400],
    ["FORBIDDEN", 403],
    ["WORKSPACE_NOT_FOUND", 404],
    ["SLUG_CONFLICT", 409],
  ] as const)(
    "maps service error %s to HTTP %i",
    async (code, expectedStatus) => {
      mocks.createApplication.mockRejectedValue(
        new CreateApplicationError(
          "Application creation failed.",
          code,
        ),
      );

      const response = await POST(
        makeRequest(JSON.stringify(validBody)),
      );

      expect(response.status).toBe(expectedStatus);
      expect(await response.json()).toEqual({
        error: "Application creation failed.",
      });
    },
  );

  it("returns a generic 500 response for unexpected failures", async () => {
    mocks.createApplication.mockRejectedValue(
      new Error("Sensitive internal database details"),
    );

    const response = await POST(
      makeRequest(JSON.stringify(validBody)),
    );

    expect(response.status).toBe(500);

    const body = await response.json();

    expect(body).toEqual({
      error: "Unable to create application.",
    });

    expect(JSON.stringify(body)).not.toContain(
      "Sensitive internal database details",
    );
  });

  it("sets no-store headers on successful responses", async () => {
    const response = await POST(
      makeRequest(JSON.stringify(validBody)),
    );

    expect(response.headers.get("cache-control")).toBe(
      "no-store, max-age=0",
    );

    expect(response.headers.get("pragma")).toBe("no-cache");
  });

  it("sets no-store headers on error responses", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await POST(
      makeRequest(JSON.stringify(validBody)),
    );

    expect(response.headers.get("cache-control")).toBe(
      "no-store, max-age=0",
    );

    expect(response.headers.get("pragma")).toBe("no-cache");
  });
});