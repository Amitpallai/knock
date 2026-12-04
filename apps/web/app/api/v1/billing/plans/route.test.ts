import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  listBillingPlans: vi.fn(),
}));

vi.mock("@knock/auth-server", () => ({
  listBillingPlans: mocks.listBillingPlans,
}));

import { GET } from "./route";

describe("billing plans API route", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.listBillingPlans.mockResolvedValue([
      {
        id: "plan_123",
        code: "starter",
        name: "Starter",
        amountPaise: 49900,
        currency: "INR",
      },
    ]);
  });

  it("returns the active plans from the public service", async () => {
    const response = await GET();

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      plans: [
        {
          id: "plan_123",
          code: "starter",
          name: "Starter",
          amountPaise: 49900,
          currency: "INR",
        },
      ],
    });
    expect(response.headers.get("cache-control")).toBe("no-store");
    expect(mocks.listBillingPlans).toHaveBeenCalledOnce();
  });

  it("returns a safe error when plan retrieval fails", async () => {
    mocks.listBillingPlans.mockRejectedValue(
      new Error("database connection details"),
    );

    const response = await GET();

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({
      error: "Unable to load billing plans.",
    });
  });
});