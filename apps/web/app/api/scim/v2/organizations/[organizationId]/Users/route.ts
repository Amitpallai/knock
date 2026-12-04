import { NextRequest } from "next/server";
import { listScimUsers, provisionScimUser } from "@knock/auth-server";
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

type Context = { params: Promise<{ organizationId: string }> };
const LIST_SCHEMA = "urn:ietf:params:scim:api:messages:2.0:ListResponse";

function location(
  request: NextRequest,
  organizationId: string,
  userId: string,
) {
  return new URL(
    `/api/scim/v2/organizations/${encodeURIComponent(organizationId)}/Users/${encodeURIComponent(userId)}`,
    request.nextUrl.origin,
  ).toString();
}

function parseInteger(value: string | null, fallback: number, max: number) {
  if (value === null) return fallback;
  if (!/^\d+$/.test(value)) return null;
  const number = Number(value);
  return Number.isSafeInteger(number) && number <= max ? number : null;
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
    let filter: { externalId?: string; userName?: string } | undefined;

    if (filterValue) {
      const match = filterValue.match(
        /^(externalId|userName)\s+eq\s+"([^"\\]{1,320})"$/i,
      );
      if (!match) {
        return scimError("The SCIM filter is not supported.", 400);
      }

      filter =
        match[1]!.toLowerCase() === "externalid"
          ? { externalId: match[2]! }
          : { userName: match[2]! };
    }

    const result = await listScimUsers({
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
      Resources: result.resources.map((user) =>
        serializeScimUser(user, location(request, organizationId, user.id)),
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

    const parsedBody = await readScimBody(request);
    if ("response" in parsedBody) return parsedBody.response;

    const user = parseScimUser(parsedBody.body);
    if (!user) {
      return scimError("The SCIM user resource is invalid.", 400);
    }

    const result = await provisionScimUser({
      environmentId: auth.auth.environmentId,
      organizationId,
      user,
    });
    const resource = serializeScimUser(
      {
        ...result.mapping,
        user: result.user,
      },
      location(request, organizationId, result.mapping.id),
    );

    return scimJson(resource, 201);
  } catch (error) {
    return scimServiceError(error);
  }
}
