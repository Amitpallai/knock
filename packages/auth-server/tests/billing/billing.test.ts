import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  billingPlanFindMany: vi.fn(),
  workspaceFindFirst: vi.fn(),
  billingProfileUpsert: vi.fn(),
  dbNull: { marker: "Prisma.DbNull" },
}));

vi.mock("database", () => ({
  prisma: {
    billingPlan: {
      findMany: mocks.billingPlanFindMany,
    },
    workspace: {
      findFirst: mocks.workspaceFindFirst,
    },
    billingProfile: {
      upsert: mocks.billingProfileUpsert,
    },
  },
  Prisma: { DbNull: mocks.dbNull },
}));

import {
  getWorkspaceBillingOverview,
  listBillingPlans,
  updateWorkspaceBillingProfile,
} from "../../src/billing/billing";

const input = {
  userId: "user_123",
  workspaceId: "workspace_123",
};

function workspaceWithRole(role: string) {
  return {
    id: input.workspaceId,
    name: "Example Workspace",
    members: [{ role }],
    billingProfile: null,
    subscriptions: [],
    payments: [],
    invoices: [],
    usageRecords: [],
  };
}

describe("billing service", () => {
  beforeEach(() => {
    vi.resetAllMocks();
  });

  describe("listBillingPlans", () => {
    it("returns only active plans using a safe public selection", async () => {
      const plans = [{ id: "plan_1", code: "starter" }];
      mocks.billingPlanFindMany.mockResolvedValue(plans);

      await expect(listBillingPlans()).resolves.toEqual(plans);

      expect(mocks.billingPlanFindMany).toHaveBeenCalledWith({
        where: { isActive: true },
        select: {
          id: true,
          code: true,
          name: true,
          description: true,
          amountPaise: true,
          currency: true,
          interval: true,
          intervalCount: true,
          totalBillingCycles: true,
          features: true,
          limits: true,
        },
        orderBy: [
          { amountPaise: "asc" },
          { createdAt: "asc" },
        ],
      });
    });
  });

  describe("getWorkspaceBillingOverview", () => {
    it("rejects invalid IDs before querying the database", async () => {
      await expect(
        getWorkspaceBillingOverview({
          ...input,
          userId: " ",
        }),
      ).rejects.toMatchObject({ code: "INVALID_INPUT" });

      expect(mocks.workspaceFindFirst).not.toHaveBeenCalled();
    });

    it("scopes the workspace query to the requesting member", async () => {
      mocks.workspaceFindFirst.mockResolvedValue(null);

      await expect(
        getWorkspaceBillingOverview(input),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });

      expect(mocks.workspaceFindFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: {
            id: input.workspaceId,
            members: {
              some: { userId: input.userId },
            },
          },
        }),
      );
    });

    it("excludes Razorpay provider identifiers from the billing overview query", async () => {
      mocks.workspaceFindFirst.mockResolvedValue(
        workspaceWithRole("BILLING"),
      );

      await getWorkspaceBillingOverview(input);

      const query = mocks.workspaceFindFirst.mock.calls[0][0];
      const selection = query.select;

      expect(selection.billingProfile.select).not.toHaveProperty(
        "razorpayCustomerId",
      );
      expect(selection.payments.select).not.toHaveProperty(
        "razorpayPaymentId",
      );
      expect(selection.payments.select).not.toHaveProperty(
        "razorpayOrderId",
      );
      expect(selection.invoices.select).not.toHaveProperty(
        "razorpayInvoiceId",
      );

      expect(selection.billingProfile.select).toHaveProperty(
        "billingEmail",
        true,
      );
      expect(selection.payments.select).toHaveProperty("amountPaise", true);
      expect(selection.invoices.select).toHaveProperty("invoiceNumber", true);
    });
    it("denies members without billing permission", async () => {
      mocks.workspaceFindFirst.mockResolvedValue(
        workspaceWithRole("VIEWER"),
      );

      await expect(
        getWorkspaceBillingOverview(input),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });

    it("allows billing members to access their workspace overview", async () => {
      const workspace = workspaceWithRole("BILLING");
      mocks.workspaceFindFirst.mockResolvedValue(workspace);

      const result = await getWorkspaceBillingOverview(input);

      expect(result).toEqual({
        id: workspace.id,
        name: workspace.name,
        billingProfile: null,
        subscriptions: [],
        payments: [],
        invoices: [],
        usageRecords: [],
      });
      expect(result).not.toHaveProperty("members");
    });

    it("allows owners and admins to access billing", async () => {
      for (const role of ["OWNER", "ADMIN"]) {
        mocks.workspaceFindFirst.mockResolvedValue(
          workspaceWithRole(role),
        );

        await expect(
          getWorkspaceBillingOverview(input),
        ).resolves.toMatchObject({
          id: input.workspaceId,
        });
      }
    });

    it("denies developers without billing permission", async () => {
      mocks.workspaceFindFirst.mockResolvedValue(
        workspaceWithRole("DEVELOPER"),
      );

      await expect(
        getWorkspaceBillingOverview(input),
      ).rejects.toMatchObject({ code: "FORBIDDEN" });
    });
  });
});

describe("updateWorkspaceBillingProfile", () => {
  beforeEach(() => {
    mocks.workspaceFindFirst.mockResolvedValue({
      members: [{ role: "OWNER" }],
    });

    mocks.billingProfileUpsert.mockResolvedValue({
      id: "profile_123",
      workspaceId: input.workspaceId,
      billingEmail: "billing@example.com",
      legalName: "Example Private Limited",
      gstin: "22AAAAA0000A1Z5",
      billingCountry: "IN",
      billingAddress: null,
      createdAt: new Date("2026-01-01T00:00:00.000Z"),
      updatedAt: new Date("2026-01-01T00:00:00.000Z"),
    });
  });

  it("rejects inaccessible workspaces before writing", async () => {
    mocks.workspaceFindFirst.mockResolvedValue(null);

    await expect(
      updateWorkspaceBillingProfile({
        ...input,
        billingEmail: "billing@example.com",
      }),
    ).rejects.toMatchObject({ code: "NOT_FOUND" });

    expect(mocks.billingProfileUpsert).not.toHaveBeenCalled();
  });

  it("denies members without billing permission", async () => {
    mocks.workspaceFindFirst.mockResolvedValue({
      members: [{ role: "VIEWER" }],
    });

    await expect(
      updateWorkspaceBillingProfile({
        ...input,
        billingEmail: "billing@example.com",
      }),
    ).rejects.toMatchObject({ code: "FORBIDDEN" });

    expect(mocks.billingProfileUpsert).not.toHaveBeenCalled();
  });

  it("allows BILLING members and normalizes profile fields", async () => {
    mocks.workspaceFindFirst.mockResolvedValue({
      members: [{ role: "BILLING" }],
    });

    await updateWorkspaceBillingProfile({
      ...input,
      billingEmail: "  billing@example.com  ",
      legalName: "  Example Private Limited  ",
      gstin: "22aaaaa0000a1z5",
      billingCountry: "in",
    });

    expect(mocks.billingProfileUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { workspaceId: input.workspaceId },
        create: expect.objectContaining({
          workspaceId: input.workspaceId,
          billingEmail: "billing@example.com",
          legalName: "Example Private Limited",
          gstin: "22AAAAA0000A1Z5",
          billingCountry: "IN",
        }),
      }),
    );
  });

  it("allows OWNER and ADMIN roles", async () => {
    for (const role of ["OWNER", "ADMIN"]) {
      mocks.workspaceFindFirst.mockResolvedValue({
        members: [{ role }],
      });

      await expect(
        updateWorkspaceBillingProfile({
          ...input,
          billingEmail: "billing@example.com",
        }),
      ).resolves.toBeDefined();
    }
  });

  it("rejects invalid email and GSTIN values", async () => {
    await expect(
      updateWorkspaceBillingProfile({
        ...input,
        billingEmail: "not-an-email",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    await expect(
      updateWorkspaceBillingProfile({
        ...input,
        gstin: "INVALID-GSTIN",
      }),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.billingProfileUpsert).not.toHaveBeenCalled();
  });

  it("rejects an empty update", async () => {
    await expect(
      updateWorkspaceBillingProfile(input),
    ).rejects.toMatchObject({ code: "INVALID_INPUT" });

    expect(mocks.billingProfileUpsert).not.toHaveBeenCalled();
  });

  it("preserves omitted fields during partial updates", async () => {
    await updateWorkspaceBillingProfile({
      ...input,
      billingEmail: "billing@example.com",
    });

    const call = mocks.billingProfileUpsert.mock.calls[0][0];

    expect(call.update).toEqual({
      billingEmail: "billing@example.com",
    });
    expect(call.update).not.toHaveProperty("legalName");
    expect(call.update).not.toHaveProperty("razorpayCustomerId");
  });

  it("uses Prisma.DbNull when clearing the billing address", async () => {
    await updateWorkspaceBillingProfile({
      ...input,
      billingAddress: null,
    });

    const call = mocks.billingProfileUpsert.mock.calls[0][0];

    expect(call.update.billingAddress).toBe(mocks.dbNull);
    expect(call.create.billingAddress).toBe(mocks.dbNull);
  });

  it("does not write or return a client-supplied Razorpay customer ID", async () => {
    await updateWorkspaceBillingProfile({
      ...input,
      billingEmail: "billing@example.com",
      razorpayCustomerId: "customer_untrusted",
    } as Parameters<typeof updateWorkspaceBillingProfile>[0]);

    const call = mocks.billingProfileUpsert.mock.calls[0][0];

    expect(call.create).not.toHaveProperty("razorpayCustomerId");
    expect(call.update).not.toHaveProperty("razorpayCustomerId");
    expect(call.select).not.toHaveProperty("razorpayCustomerId");
  });
});
