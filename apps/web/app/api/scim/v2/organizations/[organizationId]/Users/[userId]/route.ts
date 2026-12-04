import { NextRequest, NextResponse } from "next/server";
import {
  deleteScimUser,
  getScimUser,
  provisionScimUser,
} from "@knock/auth-server";
import {
  authenticateScimRequest,
  parseScimUser,
  readScimBody,
  scimError,
  scimJson,
  scimServiceError,
  serializeScimUser,
} from "@/lib/scim-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ organizationId: string; userId: string }>;
};

const USER_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:User";
const PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp";

function userLocation(
  request: NextRequest,
  organizationId: string,
  userId: string,
) {
  return new URL(
    `/api/scim/v2/organizations/${encodeURIComponent(organizationId)}/Users/${encodeURIComponent(userId)}`,
    request.nextUrl.origin,
  ).toString();
}

function currentScimUser(current: Awaited<ReturnType<typeof getScimUser>>) {
  return {
    schemas: [USER_SCHEMA],
    externalId: current.externalId,
    userName: current.userName,
    active: current.active,
    name: {
      ...(current.user.firstName ? { givenName: current.user.firstName } : {}),
      ...(current.user.lastName ? { familyName: current.user.lastName } : {}),
    },
    ...(current.user.email
      ? { emails: [{ value: current.user.email, primary: true }] }
      : {}),
  };
}

function applyPatch(
  current: ReturnType<typeof currentScimUser>,
  body: Record<string, unknown>,
) {
  if (
    !Array.isArray(body.schemas) ||
    !body.schemas.includes(PATCH_SCHEMA) ||
    !Array.isArray(body.Operations) ||
    body.Operations.length === 0 ||
    body.Operations.length > 50
  ) {
    return null;
  }

  const updated = {
    ...current,
    name: { ...current.name },
    ...(current.emails ? { emails: [...current.emails] } : {}),
  };

  for (const rawOperation of body.Operations) {
    if (
      !rawOperation ||
      typeof rawOperation !== "object" ||
      Array.isArray(rawOperation)
    ) {
      return null;
    }

    const operation = rawOperation as Record<string, unknown>;
    const op =
      typeof operation.op === "string" ? operation.op.toLowerCase() : "";
    if (op !== "add" && op !== "replace" && op !== "remove") return null;

    const path =
      typeof operation.path === "string"
        ? operation.path.toLowerCase()
        : undefined;
    const value = operation.value;

    if (!path && value && typeof value === "object" && !Array.isArray(value)) {
      const attributes = value as Record<string, unknown>;
      if (typeof attributes.active === "boolean") {
        updated.active = attributes.active;
      }
      if (typeof attributes.userName === "string") {
        updated.userName = attributes.userName;
      }
      if (attributes.name && typeof attributes.name === "object") {
        const name = attributes.name as Record<string, unknown>;
        if (typeof name.givenName === "string") {
          updated.name.givenName = name.givenName;
        }
        if (typeof name.familyName === "string") {
          updated.name.familyName = name.familyName;
        }
      }
      if (Array.isArray(attributes.emails)) {
        updated.emails = attributes.emails as typeof updated.emails;
      }
      continue;
    }

    if (path === "active" && typeof value === "boolean") {
      updated.active = value;
    } else if (path === "username" && typeof value === "string") {
      updated.userName = value;
    } else if (path === "name.givenname") {
      if (op === "remove") delete updated.name.givenName;
      else if (typeof value === "string") updated.name.givenName = value;
      else return null;
    } else if (path === "name.familyname") {
      if (op === "remove") delete updated.name.familyName;
      else if (typeof value === "string") updated.name.familyName = value;
      else return null;
    } else if (path === "emails" && Array.isArray(value)) {
      updated.emails = value as typeof updated.emails;
    } else {
      return null;
    }
  }

  return updated as Record<string, unknown>;
}

async function loadAuth(request: NextRequest, organizationId: string) {
  return authenticateScimRequest(request, organizationId);
}

export async function GET(request: NextRequest, context: Context) {
  try {
    const { organizationId, userId } = await context.params;
    const auth = await loadAuth(request, organizationId);
    if ("response" in auth) return auth.response;

    const user = await getScimUser({
      organizationId,
      scimUserId: userId,
    });

    return scimJson(
      serializeScimUser(user, userLocation(request, organizationId, user.id)),
    );
  } catch (error) {
    return scimServiceError(error);
  }
}

export async function PUT(request: NextRequest, context: Context) {
  try {
    const { organizationId, userId } = await context.params;
    const auth = await loadAuth(request, organizationId);
    if ("response" in auth) return auth.response;

    const body = await readScimBody(request);
    if ("response" in body) return body.response;

    const user = parseScimUser(body.body);
    if (!user) return scimError("The SCIM user resource is invalid.", 400);

    const current = await getScimUser({
      organizationId,
      scimUserId: userId,
    });
    if (current.externalId !== user.externalId) {
      return scimError("The SCIM externalId cannot be changed.", 400);
    }

    const updated = await provisionScimUser({
      environmentId: auth.auth.environmentId,
      organizationId,
      user,
    });

    return scimJson(
      serializeScimUser(
        { ...updated.mapping, user: updated.user },
        userLocation(request, organizationId, userId),
      ),
    );
  } catch (error) {
    return scimServiceError(error);
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { organizationId, userId } = await context.params;
    const auth = await loadAuth(request, organizationId);
    if ("response" in auth) return auth.response;

    const body = await readScimBody(request);
    if ("response" in body) return body.response;

    const current = await getScimUser({
      organizationId,
      scimUserId: userId,
    });
    const patched = applyPatch(currentScimUser(current), body.body);
    if (!patched) {
      return scimError(
        "The SCIM patch request is invalid or unsupported.",
        400,
      );
    }

    const user = parseScimUser(patched);
    if (!user) return scimError("The patched SCIM user is invalid.", 400);

    const updated = await provisionScimUser({
      environmentId: auth.auth.environmentId,
      organizationId,
      user,
    });

    return scimJson(
      serializeScimUser(
        { ...updated.mapping, user: updated.user },
        userLocation(request, organizationId, userId),
      ),
    );
  } catch (error) {
    return scimServiceError(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { organizationId, userId } = await context.params;
    const auth = await loadAuth(request, organizationId);
    if ("response" in auth) return auth.response;

    await deleteScimUser({
      organizationId,
      scimUserId: userId,
    });

    return new NextResponse(null, {
      status: 204,
      headers: {
        "Cache-Control": "no-store",
      },
    });
  } catch (error) {
    return scimServiceError(error);
  }
}
