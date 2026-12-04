import { NextRequest, NextResponse } from "next/server";
import {
  authenticateOrganizationScimToken,
  OrganizationScimError,
  type ScimUserInput,
} from "@knock/auth-server";
import { readLimitedRequestText } from "./read-limited-request-text";

const SCIM_ERROR_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:Error";
const MAX_SCIM_BODY_BYTES = 64 * 1024;
const SCIM_USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
const SCIM_GROUP_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Group";

type ScimUserRecord = {
  id: string;
  externalId: string;
  userName: string;
  active: boolean;
  createdAt: Date;
  updatedAt: Date;
  user: {
    id: string;
    email: string | null;
    username: string | null;
    firstName: string | null;
    lastName: string | null;
  };
};

type ScimGroupRecord = {
  id: string;
  externalId: string;
  displayName: string;
  createdAt: Date;
  updatedAt: Date;
  members: Array<{
    scimUser: {
      id: string;
      user: {
        email: string | null;
        username: string | null;
        firstName: string | null;
        lastName: string | null;
      };
    };
  }>;
};

export function scimJson(body: Record<string, unknown>, status = 200) {
  return NextResponse.json(body, {
    status,
    headers: {
      "Cache-Control": "no-store",
      "Content-Type": "application/scim+json; charset=utf-8",
    },
  });
}

export function scimError(detail: string, status: number) {
  const response = scimJson(
    {
      schemas: [SCIM_ERROR_SCHEMA],
      status: String(status),
      detail,
    },
    status,
  );

  if (status === 401) {
    response.headers.set("WWW-Authenticate", "Bearer");
  }

  return response;
}

export async function authenticateScimRequest(
  request: NextRequest,
  organizationId: string,
) {
  const authorization = request.headers.get("authorization");
  const match = authorization?.match(/^Bearer ([^\s]+)$/i);

  if (!match) {
    return { response: scimError("A bearer token is required.", 401) } as const;
  }

  try {
    const auth = await authenticateOrganizationScimToken({
      token: match[1]!,
      organizationId,
    });

    return { auth } as const;
  } catch (error) {
    if (error instanceof OrganizationScimError) {
      const status =
        error.code === "TOKEN_EXPIRED" ||
        error.code === "TOKEN_REVOKED" ||
        error.code === "TOKEN_INVALID"
          ? 401
          : error.code === "RATE_LIMITED"
            ? 429
            : 403;

      return { response: scimError(error.message, status) } as const;
    }

    throw error;
  }
}

export async function readScimBody(request: NextRequest) {
  const text = await readLimitedRequestText(request, MAX_SCIM_BODY_BYTES);
  if (text === null) {
    return {
      response: scimError("The SCIM request body is too large.", 413),
    } as const;
  }

  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return {
      response: scimError("The SCIM request body is invalid JSON.", 400),
    } as const;
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return {
      response: scimError("The SCIM request body must be an object.", 400),
    } as const;
  }

  return { body: value as Record<string, unknown> } as const;
}

export function parseScimUser(
  value: Record<string, unknown>,
): ScimUserInput | null {
  if (
    !Array.isArray(value.schemas) ||
    !value.schemas.includes(SCIM_USER_SCHEMA) ||
    typeof value.externalId !== "string" ||
    typeof value.userName !== "string" ||
    (value.active !== undefined && typeof value.active !== "boolean")
  ) {
    return null;
  }

  const name =
    value.name && typeof value.name === "object" && !Array.isArray(value.name)
      ? (value.name as Record<string, unknown>)
      : {};
  const emails = Array.isArray(value.emails) ? value.emails : [];
  const primaryEmail = emails.find(
    (item) =>
      item &&
      typeof item === "object" &&
      !Array.isArray(item) &&
      (item as Record<string, unknown>).primary === true,
  );
  const emailValue =
    primaryEmail && typeof primaryEmail === "object"
      ? (primaryEmail as Record<string, unknown>).value
      : emails[0] && typeof emails[0] === "object"
        ? (emails[0] as Record<string, unknown>).value
        : undefined;

  if (
    (emailValue !== undefined && typeof emailValue !== "string") ||
    (name.givenName !== undefined && typeof name.givenName !== "string") ||
    (name.familyName !== undefined && typeof name.familyName !== "string")
  ) {
    return null;
  }

  return {
    externalId: value.externalId,
    userName: value.userName,
    active: value.active !== false,
    ...(typeof emailValue === "string" ? { email: emailValue } : {}),
    ...(typeof name.givenName === "string"
      ? { givenName: name.givenName }
      : {}),
    ...(typeof name.familyName === "string"
      ? { familyName: name.familyName }
      : {}),
  };
}

export function parseScimGroup(value: Record<string, unknown>) {
  if (
    !Array.isArray(value.schemas) ||
    !value.schemas.includes(SCIM_GROUP_SCHEMA) ||
    typeof value.externalId !== "string" ||
    typeof value.displayName !== "string"
  ) {
    return null;
  }

  const rawMembers = value.members ?? [];
  if (!Array.isArray(rawMembers)) return null;

  const members: Array<{ value: string; display?: string }> = [];
  for (const rawMember of rawMembers) {
    if (
      !rawMember ||
      typeof rawMember !== "object" ||
      Array.isArray(rawMember) ||
      typeof (rawMember as Record<string, unknown>).value !== "string"
    ) {
      return null;
    }

    const member = rawMember as Record<string, unknown>;
    members.push({
      value: member.value as string,
      ...(typeof member.display === "string"
        ? { display: member.display }
        : {}),
    });
  }

  return {
    externalId: value.externalId,
    displayName: value.displayName,
    members,
  };
}

export function scimServiceError(error: unknown) {
  if (error instanceof OrganizationScimError) {
    const status =
      error.code === "NOT_FOUND"
        ? 404
        : error.code === "CONFLICT"
          ? 409
          : error.code === "FORBIDDEN"
            ? 403
            : error.code === "RATE_LIMITED"
              ? 429
              : 400;

    return scimError(error.message, status);
  }

  console.error("[Knock SCIM API]", error);
  return scimError("The SCIM request could not be completed.", 500);
}

export function serializeScimUser(record: ScimUserRecord, location: string) {
  return {
    schemas: [SCIM_USER_SCHEMA],
    id: record.id,
    externalId: record.externalId,
    userName: record.userName,
    name: {
      ...(record.user.firstName ? { givenName: record.user.firstName } : {}),
      ...(record.user.lastName ? { familyName: record.user.lastName } : {}),
    },
    displayName:
      [record.user.firstName, record.user.lastName].filter(Boolean).join(" ") ||
      record.userName,
    ...(record.user.email
      ? {
          emails: [{ value: record.user.email, type: "work", primary: true }],
        }
      : {}),
    active: record.active,
    meta: {
      resourceType: "User",
      created: record.createdAt.toISOString(),
      lastModified: record.updatedAt.toISOString(),
      location,
    },
  };
}

export function serializeScimGroup(
  record: ScimGroupRecord,
  location: string,
  userLocation: (id: string) => string,
) {
  return {
    schemas: [SCIM_GROUP_SCHEMA],
    id: record.id,
    externalId: record.externalId,
    displayName: record.displayName,
    members: record.members.map(({ scimUser }) => ({
      value: scimUser.id,
      $ref: userLocation(scimUser.id),
      type: "User",
      display:
        [scimUser.user.firstName, scimUser.user.lastName]
          .filter(Boolean)
          .join(" ") ||
        scimUser.user.email ||
        scimUser.user.username ||
        scimUser.id,
    })),
    meta: {
      resourceType: "Group",
      created: record.createdAt.toISOString(),
      lastModified: record.updatedAt.toISOString(),
      location,
    },
  };
}
