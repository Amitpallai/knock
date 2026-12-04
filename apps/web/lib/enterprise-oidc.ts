import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { createLocalJWKSet, jwtVerify } from "jose";

type OidcMetadata = {
  issuer: string;
  authorization_endpoint: string;
  token_endpoint: string;
  jwks_uri: string;
  token_endpoint_auth_methods_supported?: string[];
};

type OidcProfile = {
  subject: string;
  email: string;
  firstName: string | null;
  lastName: string | null;
};

const REQUEST_TIMEOUT_MS = 8_000;
const RESPONSE_LIMIT_BYTES = 64 * 1024;
const ALLOWED_JWT_ALGORITHMS = [
  "RS256",
  "RS384",
  "RS512",
  "PS256",
  "PS384",
  "PS512",
  "ES256",
  "ES384",
] as const;

function isLocalhost(hostname: string) {
  return (
    hostname === "localhost" ||
    hostname.endsWith(".localhost") ||
    hostname === "127.0.0.1" ||
    hostname === "::1"
  );
}

function isPublicAddress(address: string) {
  const family = isIP(address);

  if (family === 4) {
    const [a, b, c] = address.split(".").map(Number);
    if (a === undefined || b === undefined || c === undefined) return false;

    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b! >= 16 && b! <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b! >= 64 && b! <= 127) ||
      (a === 192 && b === 0) ||
      (a === 192 && b === 0 && c === 2) ||
      (a === 198 && (b === 18 || b === 19 || b === 51)) ||
      (a === 203 && b === 0 && c === 113) ||
      a >= 224
    );
  }

  if (family === 6) {
    const normalized = address.toLowerCase();
    if (normalized.startsWith("::ffff:")) {
      return isPublicAddress(normalized.slice(7));
    }

    const first = Number.parseInt(normalized.split(":")[0] || "0", 16);
    return (
      first >= 0x2000 && first <= 0x3fff && !normalized.startsWith("2001:db8:")
    );
  }

  return false;
}

async function getPinnedAddress(hostname: string) {
  const answers = await lookup(hostname, { all: true, verbatim: true });

  if (
    answers.length === 0 ||
    answers.some((answer) => !isPublicAddress(answer.address))
  ) {
    throw new Error("The OIDC provider resolved to a non-public address.");
  }

  return answers[0]!;
}

async function requestText(
  inputUrl: string,
  options: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  } = {},
) {
  const url = new URL(inputUrl);
  const developmentHttp =
    process.env.NODE_ENV !== "production" &&
    isLocalhost(url.hostname) &&
    url.protocol === "http:";

  if (url.protocol !== "https:" && !developmentHttp) {
    throw new Error("OIDC provider endpoints must use HTTPS.");
  }

  const address = developmentHttp
    ? {
        address: url.hostname === "localhost" ? "127.0.0.1" : url.hostname,
        family: 4,
      }
    : await getPinnedAddress(url.hostname);

  const transport = url.protocol === "https:" ? httpsRequest : httpRequest;

  return new Promise<string>((resolve, reject) => {
    const request = transport(
      {
        protocol: url.protocol,
        hostname: url.hostname,
        port: url.port || undefined,
        path: `${url.pathname}${url.search}`,
        method: options.method ?? "GET",
        headers: options.headers,
        servername: url.protocol === "https:" ? url.hostname : undefined,
        timeout: REQUEST_TIMEOUT_MS,
        lookup: (_hostname, _lookupOptions, callback) => {
          callback(null, address.address, address.family);
        },
      },
      (response) => {
        if (
          response.statusCode === undefined ||
          response.statusCode < 200 ||
          response.statusCode >= 300
        ) {
          response.resume();
          reject(
            new Error("The OIDC provider returned an unsuccessful response."),
          );
          return;
        }

        const chunks: Buffer[] = [];
        let length = 0;
        response.on("data", (chunk: Buffer | string) => {
          const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          length += buffer.length;
          if (length > RESPONSE_LIMIT_BYTES) {
            request.destroy(
              new Error("The OIDC provider response is too large."),
            );
            return;
          }
          chunks.push(buffer);
        });
        response.on("end", () =>
          resolve(Buffer.concat(chunks).toString("utf8")),
        );
        response.on("error", reject);
      },
    );

    request.on("timeout", () =>
      request.destroy(new Error("The OIDC provider request timed out.")),
    );
    request.on("error", reject);
    if (options.body !== undefined) request.write(options.body);
    request.end();
  });
}

async function fetchJson(
  url: string,
  options?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
  },
) {
  const text = await requestText(url, options);
  let value: unknown;

  try {
    value = JSON.parse(text);
  } catch {
    throw new Error("The OIDC provider returned invalid JSON.");
  }

  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("The OIDC provider returned invalid JSON.");
  }

  return value as Record<string, unknown>;
}

function providerEndpoint(value: unknown, issuer: URL) {
  if (typeof value !== "string" || value.length > 2048) {
    throw new Error("The OIDC provider metadata is incomplete.");
  }

  const endpoint = new URL(value);
  if (
    endpoint.origin !== issuer.origin ||
    (endpoint.protocol !== "https:" &&
      !(
        process.env.NODE_ENV !== "production" && isLocalhost(endpoint.hostname)
      ))
  ) {
    throw new Error("OIDC provider endpoints must use the issuer origin.");
  }

  return endpoint.toString();
}

export async function discoverOidcProvider(
  issuerValue: string,
): Promise<OidcMetadata> {
  const issuerString = issuerValue.trim();
  const issuer = new URL(issuerString);
  if (
    issuer.username ||
    issuer.password ||
    issuer.search ||
    issuer.hash ||
    (issuer.protocol !== "https:" &&
      !(
        process.env.NODE_ENV !== "production" &&
        isLocalhost(issuer.hostname) &&
        issuer.protocol === "http:"
      ))
  ) {
    throw new Error("The OIDC issuer URL is invalid.");
  }

  const issuerPath = issuer.pathname.replace(/\/+$/, "");
  const discoveryUrl = new URL(
    `${issuerPath}/.well-known/openid-configuration`,
    issuer.origin,
  );
  const value = await fetchJson(discoveryUrl.toString());

  if (value.issuer !== issuerString) {
    throw new Error(
      "The OIDC provider issuer does not match its configuration.",
    );
  }

  return {
    issuer: issuerString,
    authorization_endpoint: providerEndpoint(
      value.authorization_endpoint,
      issuer,
    ),
    token_endpoint: providerEndpoint(value.token_endpoint, issuer),
    jwks_uri: providerEndpoint(value.jwks_uri, issuer),
    token_endpoint_auth_methods_supported: Array.isArray(
      value.token_endpoint_auth_methods_supported,
    )
      ? value.token_endpoint_auth_methods_supported.filter(
          (method): method is string => typeof method === "string",
        )
      : undefined,
  };
}

export function createOidcAuthorizationUrl(input: {
  metadata: OidcMetadata;
  clientId: string;
  redirectUri: string;
  state: string;
  nonce: string;
  codeChallenge: string;
}) {
  const url = new URL(input.metadata.authorization_endpoint);
  url.searchParams.set("client_id", input.clientId);
  url.searchParams.set("redirect_uri", input.redirectUri);
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", "openid email profile");
  url.searchParams.set("state", input.state);
  url.searchParams.set("nonce", input.nonce);
  url.searchParams.set("code_challenge", input.codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

function formComponent(value: string) {
  return new URLSearchParams([["value", value]])
    .toString()
    .slice("value=".length);
}

export async function exchangeOidcCode(input: {
  metadata: OidcMetadata;
  clientId: string;
  clientSecret: string;
  redirectUri: string;
  code: string;
  codeVerifier: string;
  nonce: string;
}): Promise<OidcProfile> {
  const methods = input.metadata.token_endpoint_auth_methods_supported;
  const useBasicAuth = !methods || methods.includes("client_secret_basic");
  if (!useBasicAuth && !methods?.includes("client_secret_post")) {
    throw new Error(
      "The OIDC provider requires an unsupported client authentication method.",
    );
  }

  const tokenBody = new URLSearchParams({
    grant_type: "authorization_code",
    code: input.code,
    redirect_uri: input.redirectUri,
    code_verifier: input.codeVerifier,
    ...(useBasicAuth
      ? {}
      : { client_id: input.clientId, client_secret: input.clientSecret }),
  }).toString();

  const tokens = await fetchJson(input.metadata.token_endpoint, {
    method: "POST",
    headers: {
      "Content-Type": "application/x-www-form-urlencoded",
      Accept: "application/json",
      ...(useBasicAuth
        ? {
            Authorization: `Basic ${Buffer.from(
              `${formComponent(input.clientId)}:${formComponent(input.clientSecret)}`,
            ).toString("base64")}`,
          }
        : {}),
    },
    body: tokenBody,
  });

  if (typeof tokens.id_token !== "string" || tokens.id_token.length > 32_768) {
    throw new Error(
      "The OIDC token response did not contain a valid ID token.",
    );
  }

  const jwks = await fetchJson(input.metadata.jwks_uri);
  if (!Array.isArray(jwks.keys) || jwks.keys.length === 0) {
    throw new Error("The OIDC provider returned no signing keys.");
  }

  const { payload } = await jwtVerify(
    tokens.id_token,
    createLocalJWKSet(jwks as { keys: Array<Record<string, unknown>> }),
    {
      issuer: input.metadata.issuer,
      audience: input.clientId,
      algorithms: [...ALLOWED_JWT_ALGORITHMS],
      requiredClaims: ["iss", "aud", "sub", "exp", "iat"],
      maxTokenAge: "5m",
    },
  );

  if (
    typeof payload.sub !== "string" ||
    payload.sub.length === 0 ||
    payload.sub.length > 255 ||
    payload.nonce !== input.nonce ||
    (payload.azp !== undefined && payload.azp !== input.clientId) ||
    (Array.isArray(payload.aud) &&
      payload.aud.length > 1 &&
      payload.azp !== input.clientId) ||
    typeof payload.email !== "string" ||
    payload.email.length > 320 ||
    payload.email_verified !== true ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(payload.email)
  ) {
    throw new Error("The OIDC ID token claims are invalid.");
  }

  return {
    subject: payload.sub,
    email: payload.email,
    firstName:
      typeof payload.given_name === "string"
        ? payload.given_name.slice(0, 100)
        : null,
    lastName:
      typeof payload.family_name === "string"
        ? payload.family_name.slice(0, 100)
        : null,
  };
}

export type { OidcMetadata, OidcProfile };
