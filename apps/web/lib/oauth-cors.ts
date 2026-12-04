import { NextRequest, NextResponse } from "next/server";

export async function getOAuthCorsHeaders(
  environmentId: string,
  origin: string | null,
): Promise<Headers | null> {
  if (!origin) return new Headers({ Vary: "Origin" });

  let parsedOrigin: URL;

  try {
    parsedOrigin = new URL(origin);
  } catch {
    return null;
  }

  if (
    parsedOrigin.origin !== origin ||
    !["http:", "https:"].includes(parsedOrigin.protocol) ||
    parsedOrigin.username ||
    parsedOrigin.password
  ) {
    return null;
  }

  const { prisma } = await import("database");

  const environment = await prisma.environment.findUnique({
    where: { id: environmentId },
    select: {
      redirectUris: {
        select: { uri: true },
      },
    },
  });

  if (!environment) return null;

  const allowed = environment.redirectUris.some((entry) => {
    try {
      const redirect = new URL(entry.uri);

      return (
        redirect.origin === origin &&
        !redirect.username &&
        !redirect.password &&
        ["http:", "https:"].includes(redirect.protocol)
      );
    } catch {
      return false;
    }
  });

  if (!allowed) return null;

  return new Headers({
    Vary: "Origin",
    "Access-Control-Allow-Origin": origin,
    "Access-Control-Allow-Headers": "Authorization, Content-Type",
    "Access-Control-Max-Age": "600",
  });
}

export function applyOAuthCors(
  response: NextResponse,
  corsHeaders: Headers,
): NextResponse {
  const headers = new Headers(response.headers);

  corsHeaders.forEach((value, key) => {
    if (key.toLowerCase() === "vary") {
      const existing = headers.get("Vary");
      const values = new Set(
        `${existing ?? ""}, ${value}`
          .split(",")
          .map((item) => item.trim())
          .filter(Boolean),
      );

      headers.set("Vary", [...values].join(", "));
    } else {
      headers.set(key, value);
    }
  });

  return new NextResponse(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers,
  });
}

export async function oauthOptionsResponse(
  request: NextRequest,
  environmentId: string | null,
  methods: string,
): Promise<NextResponse> {
  if (!environmentId) {
    return NextResponse.json(
      { error: "invalid_request" },
      { status: 400 },
    );
  }

  const origin = request.headers.get("origin");
  const requestedMethod = request.headers.get(
    "access-control-request-method",
  );

  const requestedHeaders = (
    request.headers.get("access-control-request-headers") ?? ""
  )
    .split(",")
    .map((header) => header.trim().toLowerCase())
    .filter(Boolean);

  const allowedMethods = methods
    .split(",")
    .map((method) => method.trim().toUpperCase());

  const allowedHeaders = new Set(["authorization", "content-type"]);

  if (
    !origin ||
    !requestedMethod ||
    !allowedMethods.includes(requestedMethod.toUpperCase()) ||
    requestedHeaders.some((header) => !allowedHeaders.has(header))
  ) {
    return new NextResponse(null, {
      status: 403,
      headers: { Vary: "Origin" },
    });
  }

  const headers = await getOAuthCorsHeaders(environmentId, origin);

  if (!headers) {
    return new NextResponse(null, {
      status: 403,
      headers: { Vary: "Origin" },
    });
  }

  headers.set("Access-Control-Allow-Methods", methods);

  return new NextResponse(null, {
    status: 204,
    headers,
  });
}