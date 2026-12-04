import { NextRequest, NextResponse } from "next/server";
import {
  deleteScimGroup,
  getScimGroup,
  provisionScimGroup,
} from "@knock/auth-server";
import {
  authenticateScimRequest,
  parseScimGroup,
  readScimBody,
  scimError,
  scimJson,
  scimServiceError,
  serializeScimGroup,
} from "@/lib/scim-api";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

type Context = {
  params: Promise<{ organizationId: string; groupId: string }>;
};

const GROUP_SCHEMA = "urn:ietf:params:scim:schemas:core:2.0:Group";
const PATCH_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:PatchOp";

type ScimGroupPatchResource = {
  schemas: string[];
  externalId: string;
  displayName: string;
  members: Array<{ value: string; display?: string }>;
};

function groupLocation(
  request: NextRequest,
  organizationId: string,
  groupId: string,
) {
  return new URL(
    `/api/scim/v2/organizations/${encodeURIComponent(organizationId)}/Groups/${encodeURIComponent(groupId)}`,
    request.nextUrl.origin,
  ).toString();
}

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

function currentScimGroup(
  current: Awaited<ReturnType<typeof getScimGroup>>,
): ScimGroupPatchResource {
  return {
    schemas: [GROUP_SCHEMA],
    externalId: current.externalId,
    displayName: current.displayName,
    members: current.members.map(({ scimUser }) => ({
      value: scimUser.id,
      display:
        [scimUser.user.firstName, scimUser.user.lastName]
          .filter(Boolean)
          .join(" ") ||
        scimUser.user.email ||
        scimUser.user.username ||
        scimUser.id,
    })),
  };
}

function applyGroupPatch(
  current: ScimGroupPatchResource,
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
    members: [...current.members],
  };

  for (const raw of body.Operations) {
    if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
    const operation = raw as Record<string, unknown>;
    const op =
      typeof operation.op === "string" ? operation.op.toLowerCase() : "";
    if (op !== "add" && op !== "remove" && op !== "replace") return null;

    const path =
      typeof operation.path === "string"
        ? operation.path.toLowerCase()
        : undefined;
    const value = operation.value;

    if (!path && value && typeof value === "object" && !Array.isArray(value)) {
      const attributes = value as Record<string, unknown>;
      if (typeof attributes.displayName === "string") {
        updated.displayName = attributes.displayName;
      }
      if (Array.isArray(attributes.members)) {
        const members = attributes.members as Array<{ value?: unknown }>;
        if (members.some((member) => typeof member?.value !== "string")) {
          return null;
        }
        updated.members =
          op === "add"
            ? [
                ...updated.members,
                ...members.map((member) => ({ value: member.value as string })),
              ]
            : members.map((member) => ({ value: member.value as string }));
      }
      continue;
    }

    if (path === "displayname" && typeof value === "string") {
      updated.displayName = value;
      continue;
    }

    if (path === "members" && Array.isArray(value)) {
      const members = value as Array<{ value?: unknown }>;
      if (members.some((member) => typeof member?.value !== "string")) {
        return null;
      }
      const values = members.map((member) => member.value as string);
      if (op === "add") {
        updated.members = [
          ...updated.members,
          ...values.map((memberId) => ({ value: memberId })),
        ];
      } else if (op === "remove") {
        const remove = new Set(values);
        updated.members = updated.members.filter(
          (member) => !remove.has(member.value),
        );
      } else {
        updated.members = values.map((memberId) => ({ value: memberId }));
      }
      continue;
    }

    return null;
  }

  return updated as Record<string, unknown>;
}

export async function GET(request: NextRequest, context: Context) {
  try {
    const { organizationId, groupId } = await context.params;
    const auth = await authenticateScimRequest(request, organizationId);
    if ("response" in auth) return auth.response;

    const group = await getScimGroup({ organizationId, groupId });
    return scimJson(
      serializeScimGroup(
        group,
        groupLocation(request, organizationId, group.id),
        (userId) => userLocation(request, organizationId, userId),
      ),
    );
  } catch (error) {
    return scimServiceError(error);
  }
}

export async function PUT(request: NextRequest, context: Context) {
  try {
    const { organizationId, groupId } = await context.params;
    const auth = await authenticateScimRequest(request, organizationId);
    if ("response" in auth) return auth.response;

    const body = await readScimBody(request);
    if ("response" in body) return body.response;
    const group = parseScimGroup(body.body);
    if (!group) return scimError("The SCIM group resource is invalid.", 400);

    const current = await getScimGroup({ organizationId, groupId });
    if (current.externalId !== group.externalId) {
      return scimError("The SCIM externalId cannot be changed.", 400);
    }

    const updated = await provisionScimGroup({ organizationId, ...group });
    return scimJson(
      serializeScimGroup(
        updated,
        groupLocation(request, organizationId, groupId),
        (userId) => userLocation(request, organizationId, userId),
      ),
    );
  } catch (error) {
    return scimServiceError(error);
  }
}

export async function PATCH(request: NextRequest, context: Context) {
  try {
    const { organizationId, groupId } = await context.params;
    const auth = await authenticateScimRequest(request, organizationId);
    if ("response" in auth) return auth.response;

    const body = await readScimBody(request);
    if ("response" in body) return body.response;
    const current = await getScimGroup({ organizationId, groupId });
    const patched = applyGroupPatch(currentScimGroup(current), body.body);
    if (!patched) {
      return scimError(
        "The SCIM patch request is invalid or unsupported.",
        400,
      );
    }

    const group = parseScimGroup(patched);
    if (!group) return scimError("The patched SCIM group is invalid.", 400);
    const updated = await provisionScimGroup({ organizationId, ...group });

    return scimJson(
      serializeScimGroup(
        updated,
        groupLocation(request, organizationId, groupId),
        (userId) => userLocation(request, organizationId, userId),
      ),
    );
  } catch (error) {
    return scimServiceError(error);
  }
}

export async function DELETE(request: NextRequest, context: Context) {
  try {
    const { organizationId, groupId } = await context.params;
    const auth = await authenticateScimRequest(request, organizationId);
    if ("response" in auth) return auth.response;

    await deleteScimGroup({ organizationId, groupId });
    return new NextResponse(null, {
      status: 204,
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    return scimServiceError(error);
  }
}
