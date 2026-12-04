import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  listCustomerUsers: vi.fn(),
  getPlatformUser: vi.fn(),
  setCustomerUserDisabledState: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class UserDirectoryError extends Error {
    constructor(
      message: string,
      public readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN",
    ) {
      super(message);
      this.name = "UserDirectoryError";
    }
  }

  return {
    listCustomerUsers: mocks.listCustomerUsers,
    setCustomerUserDisabledState: mocks.setCustomerUserDisabledState,
    UserDirectoryError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { GET, PATCH } from "./route";
import { UserDirectoryError } from "@knock/auth-server";

const URL =
  "http://localhost:3000/api/v1/platform/environments/env_123/users";

const context = {
  params: Promise.resolve({ environmentId: "env_123" }),
};

function makeRequest(query = "") {
  return new NextRequest(`${URL}${query}`);
}

const result = {
  environment: {
    id: "env_123",
    type: "DEVELOPMENT",
    applicationId: "app_123",
    applicationName: "Example",
  },
  users: [],
  pagination: {
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  },
};

function makePatchRequest(body: unknown, origin = "http://localhost:3000") {
  return new NextRequest(URL, {
    method: "PATCH",
    headers: {
      origin,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });
}
describe("GET /api/v1/platform/environments/[environmentId]/users", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPlatformUser.mockResolvedValue({ id: "user_123" });
    mocks.listCustomerUsers.mockResolvedValue(result);
    mocks.setCustomerUserDisabledState.mockResolvedValue({
      id: "customer_456",
      disabledAt: new Date("2026-11-30T00:00:00.000Z"),
    });
  });

  it("lists customer users for the authenticated environment", async () => {
    const response = await GET(makeRequest(), context);

    expect(response.status).toBe(200);
    expect(mocks.listCustomerUsers).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
      page: undefined,
      pageSize: undefined,
      search: undefined,
      status: undefined,
    });

    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(response.headers.get("pragma")).toBe("no-cache");
    expect(await response.json()).toEqual(result);
  });

  it("passes supported search and pagination parameters", async () => {
    const response = await GET(
      makeRequest("?page=2&pageSize=50&search=alex&status=verified"),
      context,
    );

    expect(response.status).toBe(200);
    expect(mocks.listCustomerUsers).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
      page: 2,
      pageSize: 50,
      search: "alex",
      status: "verified",
    });
  });

  it("rejects unauthenticated requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await GET(makeRequest(), context);

    expect(response.status).toBe(401);
    expect(mocks.listCustomerUsers).not.toHaveBeenCalled();
  });

  it.each([
    "?page=0",
    "?page=-1",
    "?page=abc",
    "?pageSize=101",
    "?pageSize=0",
    "?status=unknown",
    `?search=${"a".repeat(201)}`,
  ])("rejects invalid query parameters: %s", async (query) => {
    const response = await GET(makeRequest(query), context);

    expect(response.status).toBe(400);
    expect(mocks.listCustomerUsers).not.toHaveBeenCalled();
  });

  it("maps permission errors to 403", async () => {
    mocks.listCustomerUsers.mockRejectedValue(
      new UserDirectoryError("Forbidden.", "FORBIDDEN"),
    );

    const response = await GET(makeRequest(), context);

    expect(response.status).toBe(403);
  });

  it("maps missing environments to 404", async () => {
    mocks.listCustomerUsers.mockRejectedValue(
      new UserDirectoryError("Not found.", "NOT_FOUND"),
    );

    const response = await GET(makeRequest(), context);

    expect(response.status).toBe(404);
  });

  it("maps service input errors to 400", async () => {
    mocks.listCustomerUsers.mockRejectedValue(
      new UserDirectoryError("Invalid input.", "INVALID_INPUT"),
    );

    const response = await GET(makeRequest(), context);

    expect(response.status).toBe(400);
  });

  it("returns a generic 500 without exposing unexpected errors", async () => {
    mocks.listCustomerUsers.mockRejectedValue(
      new Error("sensitive database detail"),
    );

    const response = await GET(makeRequest(), context);
    const body = await response.json();

    expect(response.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("sensitive database detail");
  });
});

describe("PATCH /api/v1/platform/environments/[environmentId]/users", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.getPlatformUser.mockResolvedValue({ id: "user_123" });
    mocks.setCustomerUserDisabledState.mockResolvedValue({
      id: "customer_456",
      disabledAt: new Date("2026-11-30T00:00:00.000Z"),
    });
  });

  it("rejects requests without an Origin header", async () => {
    const request = new NextRequest(URL, {
      method: "PATCH",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ userId: "customer_456", disabled: true }),
    });

    const response = await PATCH(request, context);

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.setCustomerUserDisabledState).not.toHaveBeenCalled();
  });

  it("rejects a mismatched Origin header", async () => {
    const response = await PATCH(
      makePatchRequest(
        { userId: "customer_456", disabled: true },
        "https://attacker.example",
      ),
      context,
    );

    expect(response.status).toBe(403);
    expect(mocks.getPlatformUser).not.toHaveBeenCalled();
    expect(mocks.setCustomerUserDisabledState).not.toHaveBeenCalled();
  });

  it("rejects unauthenticated same-origin requests", async () => {
    mocks.getPlatformUser.mockResolvedValue(null);

    const response = await PATCH(
      makePatchRequest({ userId: "customer_456", disabled: true }),
      context,
    );

    expect(response.status).toBe(401);
    expect(mocks.setCustomerUserDisabledState).not.toHaveBeenCalled();
  });

  it("rejects invalid account update bodies", async () => {
    const response = await PATCH(
      makePatchRequest({ userId: " ", disabled: true }),
      context,
    );

    expect(response.status).toBe(400);
    expect(mocks.setCustomerUserDisabledState).not.toHaveBeenCalled();
  });

  it("updates a customer account for an authenticated same-origin admin", async () => {
    const response = await PATCH(
      makePatchRequest({ userId: "customer_456", disabled: true }),
      context,
    );

    expect(response.status).toBe(200);
    expect(mocks.setCustomerUserDisabledState).toHaveBeenCalledWith({
      userId: "user_123",
      environmentId: "env_123",
      targetUserId: "customer_456",
      disabled: true,
      userAgent: null,
    });

    expect(response.headers.get("cache-control")).toContain("no-store");
    expect(await response.json()).toMatchObject({
      id: "customer_456",
      disabledAt: "2026-11-30T00:00:00.000Z",
    });
  });

  it("maps service permission errors to 403", async () => {
    mocks.setCustomerUserDisabledState.mockRejectedValue(
      new UserDirectoryError("Forbidden.", "FORBIDDEN"),
    );

    const response = await PATCH(
      makePatchRequest({ userId: "customer_456", disabled: true }),
      context,
    );

    expect(response.status).toBe(403);
  });

  it("does not expose unexpected service errors", async () => {
    mocks.setCustomerUserDisabledState.mockRejectedValue(
      new Error("sensitive database detail"),
    );

    const response = await PATCH(
      makePatchRequest({ userId: "customer_456", disabled: true }),
      context,
    );

    const body = await response.json();
    expect(response.status).toBe(500);
    expect(JSON.stringify(body)).not.toContain("sensitive database detail");
  });
});