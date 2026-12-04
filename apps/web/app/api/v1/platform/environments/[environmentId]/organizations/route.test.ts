import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const mocks = vi.hoisted(() => ({
  listCustomerOrganizations: vi.fn(),
  getPlatformUser: vi.fn(),
}));

vi.mock("@knock/auth-server", () => {
  class OrganizationDirectoryError extends Error {
    constructor(
      message: string,
      public readonly code: "INVALID_INPUT" | "NOT_FOUND" | "FORBIDDEN",
    ) {
      super(message);
      this.name = "OrganizationDirectoryError";
    }
  }

  return {
    listCustomerOrganizations: mocks.listCustomerOrganizations,
    OrganizationDirectoryError,
  };
});

vi.mock("@/lib/platform-auth", () => ({
  getPlatformUser: mocks.getPlatformUser,
}));

import { GET } from "./route";
import { OrganizationDirectoryError } from "@knock/auth-server";

const URL =
  "http://localhost:3000/api/v1/platform/environments/env_123/organizations";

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
  organizations: [],
  pagination: {
    page: 1,
    pageSize: 25,
    total: 0,
    totalPages: 0,
    hasNextPage: false,
    hasPreviousPage: false,
  },
};

describe(
  "GET /api/v1/platform/environments/[environmentId]/organizations",
  () => {
    beforeEach(() => {
      vi.clearAllMocks();
      mocks.getPlatformUser.mockResolvedValue({ id: "user_123" });
      mocks.listCustomerOrganizations.mockResolvedValue(result);
    });

    it("lists customer organizations for the authenticated environment", async () => {
      const response = await GET(makeRequest(), context);

      expect(response.status).toBe(200);
      expect(mocks.listCustomerOrganizations).toHaveBeenCalledWith({
        userId: "user_123",
        environmentId: "env_123",
        page: undefined,
        pageSize: undefined,
        search: undefined,
      });

      expect(response.headers.get("cache-control")).toContain("no-store");
      expect(response.headers.get("pragma")).toBe("no-cache");
      expect(await response.json()).toEqual(result);
    });

    it("passes supported search and pagination parameters", async () => {
      const response = await GET(
        makeRequest("?page=2&pageSize=50&search=acme"),
        context,
      );

      expect(response.status).toBe(200);
      expect(mocks.listCustomerOrganizations).toHaveBeenCalledWith({
        userId: "user_123",
        environmentId: "env_123",
        page: 2,
        pageSize: 50,
        search: "acme",
      });
    });

    it("rejects unauthenticated requests", async () => {
      mocks.getPlatformUser.mockResolvedValue(null);

      const response = await GET(makeRequest(), context);

      expect(response.status).toBe(401);
      expect(mocks.listCustomerOrganizations).not.toHaveBeenCalled();
    });

    it.each([
      "?page=0",
      "?page=-1",
      "?page=abc",
      "?pageSize=101",
      "?pageSize=0",
      `?search=${"a".repeat(201)}`,
      "?unexpected=value",
    ])("rejects invalid query parameters: %s", async (query) => {
      const response = await GET(makeRequest(query), context);

      expect(response.status).toBe(400);
      expect(mocks.listCustomerOrganizations).not.toHaveBeenCalled();
    });

    it("maps permission errors to 403", async () => {
      mocks.listCustomerOrganizations.mockRejectedValue(
        new OrganizationDirectoryError("Forbidden.", "FORBIDDEN"),
      );

      const response = await GET(makeRequest(), context);

      expect(response.status).toBe(403);
    });

    it("maps missing environments to 404", async () => {
      mocks.listCustomerOrganizations.mockRejectedValue(
        new OrganizationDirectoryError("Not found.", "NOT_FOUND"),
      );

      const response = await GET(makeRequest(), context);

      expect(response.status).toBe(404);
    });

    it("maps service input errors to 400", async () => {
      mocks.listCustomerOrganizations.mockRejectedValue(
        new OrganizationDirectoryError("Invalid input.", "INVALID_INPUT"),
      );

      const response = await GET(makeRequest(), context);

      expect(response.status).toBe(400);
    });

    it("returns a generic 500 without exposing unexpected errors", async () => {
      mocks.listCustomerOrganizations.mockRejectedValue(
        new Error("sensitive database detail"),
      );

      const response = await GET(makeRequest(), context);
      const body = await response.json();

      expect(response.status).toBe(500);
      expect(JSON.stringify(body)).not.toContain(
        "sensitive database detail",
      );
    });
  },
);
