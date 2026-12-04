import { describe, expect, it } from "vitest";
import {
  getWorkspacePermissions,
  hasWorkspacePermission,
} from "../../src/workspaces/permissions";

describe("workspace permissions", () => {
  it("allows developers to manage development resources", () => {
    expect(hasWorkspacePermission("DEVELOPER", "applications.create")).toBe(true);
    expect(hasWorkspacePermission("DEVELOPER", "applications.update")).toBe(true);
    expect(hasWorkspacePermission("DEVELOPER", "domains.manage")).toBe(true);
    expect(hasWorkspacePermission("DEVELOPER", "api_keys.manage")).toBe(true);
    expect(hasWorkspacePermission("DEVELOPER", "service_accounts.manage")).toBe(true);
    expect(hasWorkspacePermission("DEVELOPER", "signing_keys.manage")).toBe(true);
  });

  it("allows admins to manage resources and members", () => {
    expect(hasWorkspacePermission("ADMIN", "applications.create")).toBe(true);
    expect(hasWorkspacePermission("ADMIN", "members.manage")).toBe(true);
  });

  it("does not allow admins to delete applications", () => {
    expect(hasWorkspacePermission("ADMIN", "applications.delete")).toBe(false);
  });

  it("allows only owners to delete applications", () => {
    expect(hasWorkspacePermission("OWNER", "applications.delete")).toBe(true);
    expect(hasWorkspacePermission("DEVELOPER", "applications.delete")).toBe(false);
  });

  it("allows only owners and admins to read customer users", () => {
    expect(hasWorkspacePermission("OWNER", "users.read")).toBe(true);
    expect(hasWorkspacePermission("ADMIN", "users.read")).toBe(true);
    expect(hasWorkspacePermission("DEVELOPER", "users.read")).toBe(false);
    expect(hasWorkspacePermission("BILLING", "users.read")).toBe(false);
    expect(hasWorkspacePermission("VIEWER", "users.read")).toBe(false);
  });

  it("allows only owners to impersonate customer users", () => {
    expect(hasWorkspacePermission("OWNER", "users.impersonate")).toBe(true);
    expect(hasWorkspacePermission("ADMIN", "users.impersonate")).toBe(false);
    expect(hasWorkspacePermission("DEVELOPER", "users.impersonate")).toBe(false);
  });
  it("allows only owners and admins to read customer organizations", () => {
    expect(hasWorkspacePermission("OWNER", "organizations.read")).toBe(true);
    expect(hasWorkspacePermission("ADMIN", "organizations.read")).toBe(true);
    expect(hasWorkspacePermission("DEVELOPER", "organizations.read")).toBe(false);
    expect(hasWorkspacePermission("BILLING", "organizations.read")).toBe(false);
    expect(hasWorkspacePermission("VIEWER", "organizations.read")).toBe(false);
  });
  it("allows only owners and admins to manage members", () => {
    expect(hasWorkspacePermission("OWNER", "members.manage")).toBe(true);
    expect(hasWorkspacePermission("ADMIN", "members.manage")).toBe(true);
    expect(hasWorkspacePermission("DEVELOPER", "members.manage")).toBe(false);
    expect(hasWorkspacePermission("BILLING", "members.manage")).toBe(false);
    expect(hasWorkspacePermission("VIEWER", "members.manage")).toBe(false);
  });

  it("allows billing users to manage billing without workspace administration", () => {
    expect(hasWorkspacePermission("BILLING", "billing.manage")).toBe(true);
    expect(hasWorkspacePermission("BILLING", "members.manage")).toBe(false);
    expect(hasWorkspacePermission("BILLING", "applications.create")).toBe(false);
    expect(getWorkspacePermissions("BILLING")).toEqual(["billing.manage"]);
  });

  it("does not grant billing management to developers or viewers", () => {
    expect(hasWorkspacePermission("DEVELOPER", "billing.manage")).toBe(false);
    expect(hasWorkspacePermission("VIEWER", "billing.manage")).toBe(false);
    expect(getWorkspacePermissions("VIEWER")).toEqual([]);
  });

  it("allows owners and admins to manage billing", () => {
    expect(hasWorkspacePermission("OWNER", "billing.manage")).toBe(true);
    expect(hasWorkspacePermission("ADMIN", "billing.manage")).toBe(true);
  });

  it("denies unknown and empty roles", () => {
    expect(hasWorkspacePermission("", "applications.create")).toBe(false);
    expect(hasWorkspacePermission("UNKNOWN", "domains.manage")).toBe(false);
    expect(getWorkspacePermissions("UNKNOWN")).toEqual([]);
  });

  it("returns only the permissions granted to the owner", () => {
    expect(getWorkspacePermissions("OWNER")).toHaveLength(17);
    expect(hasWorkspacePermission("OWNER", "service_accounts.manage")).toBe(true);
    expect(hasWorkspacePermission("OWNER", "security.manage")).toBe(true);
    expect(hasWorkspacePermission("OWNER", "analytics.manage")).toBe(true);
  });
});
