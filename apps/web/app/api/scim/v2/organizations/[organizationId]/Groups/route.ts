import { NextRequest } from "next/server";
import { listScimGroups, provisionScimGroup } from "@knock/auth-server";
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

type Context = { params: Promise<{ organizationId: string }> };
const LIST_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:ListResponse";

function parseInteger(value: string | null, fallback: number, max: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number <= max ? number : null;
}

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

export async function GET(request: NextRequest, context: Context) {
  try {
    const { organizationId } = await context.params;
    const auth = await authenticateScimRequest(request, organizationId);
    if ("response" in auth) return auth.response;

    const startIndex = parseInteger(
      request.nextUrl.searchParams.get("startIndex"),
      1,
      1_000_000,
    );
    const count = parseInteger(
      request.nextUrl.searchParams.get("count"),
      100,
      100,
    );
    if (startIndex === null || startIndex < 1 || count === null) {
      return scimError("Invalid SCIM pagination parameters.", 400);
    }

    const filterValue = request.nextUrl.searchParams.get("filter");
    let filter: { externalId?: string; displayName?: string } | undefined;
    if (filterValue) {
      const match = filterValue.match(
        /^(externalId|displayName)\s+eq\s+"([^"\\]{1,255})"$/i,
      );
      if (!match) return scimError("The SCIM filter is not supported.", 400);
      filter =
        match[1]!.toLowerCase() === "externalid"
          ? { externalId: match[2]! }
          : { displayName: match[2]! };
    }

    const result = await listScimGroups({
      organizationId,
      startIndex,
      count,
      filter,
    });

    return scimJson({
      schemas: [LIST_SCHEMA],
      totalResults: result.totalResults,
      startIndex,
      itemsPerPage: result.resources.length,
      Resources: result.resources.map((group) =>
        serializeScimGroup(
          group,
          groupLocation(request, organizationId, group.id),
          (userId) => userLocation(request, organizationId, userId),
        ),
      ),
    });
  } catch (error) {
    return scimServiceError(error);
  }
}

export async function POST(request: NextRequest, context: Context) {
  try {
    const { organizationId } = await context.params;
    const auth = await authenticateScimRequest(request, organizationId);
    if ("response" in auth) return auth.response;

    const body = await readScimBody(request);
    if ("response" in body) return body.response;

    const group = parseScimGroup(body.body);
    if (!group) return scimError("The SCIM group resource is invalid.", 400);

    const created = await provisionScimGroup({
      organizationId,
      ...group,
    });

    return scimJson(
      serializeScimGroup(
        created,
        groupLocation(request, organizationId, created.id),
        (userId) => userLocation(request, organizationId, userId),
      ),
      201,
    );
  } catch (error) {
    return scimServiceError(error);
  }
}
