import { createServer, type Server } from "node:http";
import {
  generateKeyPairSync,
  randomUUID,
} from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { SignJWT } from "jose";

import {
  KnockConfigurationError,
  createKnockSessionVerifier,
} from "../src/index";

const environmentId = "test_environment";
const issuer = `knock:${environmentId}`;

const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});

const publicJwk = {
  ...publicKey.export({ format: "jwk" }),
  kid: "test-signing-key",
  alg: "RS256",
  use: "sig",
};

const servers: Server[] = [];

async function startJwksServer() {
  const server = createServer((request, response) => {
    if (
      request.url !==
      `/api/v1/public/environments/${environmentId}/jwks`
    ) {
      response.writeHead(404);
      response.end();
      return;
    }

    response.writeHead(200, {
      "Content-Type": "application/jwk-set+json",
      "Cache-Control": "public, max-age=60",
    });

    response.end(JSON.stringify({ keys: [publicJwk] }));
  });

  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", resolve);
  });

  servers.push(server);

  const address = server.address();

  if (!address || typeof address === "string") {
    throw new Error("Unable to determine test server address.");
  }

  return `http://127.0.0.1:${address.port}`;
}

async function createToken(input?: {
  subject?: string;
  sessionId?: string;
  issuer?: string;
  audience?: string;
  expiresIn?: number;
  scope?: string;
}) {
  const now = Math.floor(Date.now() / 1000);

  return new SignJWT({
    sid: input?.sessionId ?? randomUUID(),
    scope: input?.scope ?? "profile:read email:read",
  })
    .setProtectedHeader({
      alg: "RS256",
      typ: "JWT",
      kid: "test-signing-key",
    })
    .setIssuer(input?.issuer ?? issuer)
    .setAudience(input?.audience ?? issuer)
    .setSubject(input?.subject ?? "test-user")
    .setIssuedAt(now)
    .setExpirationTime(
      now + (input?.expiresIn ?? 300),
    )
    .sign(privateKey);
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(
      (server) =>
        new Promise<void>((resolve, reject) => {
          server.close((error) => {
            if (error) reject(error);
            else resolve();
          });
        }),
    ),
  );
});

describe("Knock SDK session verifier", () => {
  it("verifies a valid RS256 access token using public JWKS", async () => {
    const baseUrl = await startJwksServer();

    const verifier = createKnockSessionVerifier({
      baseUrl,
      environmentId,
    });

    const token = await createToken();
    const claims = await verifier.verifyAccessToken(token);

    expect(claims).not.toBeNull();
    expect(claims?.sub).toBe("test-user");
    expect(claims?.sid).toBeTruthy();
    expect(claims?.iss).toBe(issuer);
    expect(claims?.aud).toBe(issuer);
    expect(claims?.scope).toBe("profile:read email:read");
  });

  it("rejects a token with an incorrect issuer", async () => {
    const baseUrl = await startJwksServer();

    const verifier = createKnockSessionVerifier({
      baseUrl,
      environmentId,
    });

    const token = await createToken({
      issuer: "knock:another_environment",
    });

    expect(
      await verifier.verifyAccessToken(token),
    ).toBeNull();
  });

  it("rejects an expired token", async () => {
    const baseUrl = await startJwksServer();

    const verifier = createKnockSessionVerifier({
      baseUrl,
      environmentId,
    });

    const token = await createToken({
      expiresIn: -60,
    });

    expect(
      await verifier.verifyAccessToken(token),
    ).toBeNull();
  });

  it("rejects malformed tokens", async () => {
    const baseUrl = await startJwksServer();

    const verifier = createKnockSessionVerifier({
      baseUrl,
      environmentId,
    });

    expect(
      await verifier.verifyAccessToken("not-a-jwt"),
    ).toBeNull();
  });

  it("rejects tokens signed by an unknown key", async () => {
    const baseUrl = await startJwksServer();

    const verifier = createKnockSessionVerifier({
      baseUrl,
      environmentId,
    });

    const otherPair = generateKeyPairSync("rsa", {
      modulusLength: 2048,
    });

    const token = await new SignJWT({
      sid: randomUUID(),
    })
      .setProtectedHeader({
        alg: "RS256",
        typ: "JWT",
        kid: "unknown-key",
      })
      .setIssuer(issuer)
      .setAudience(issuer)
      .setSubject("test-user")
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(otherPair.privateKey);

    expect(
      await verifier.verifyAccessToken(token),
    ).toBeNull();
  });

  it("rejects insecure non-localhost base URLs", () => {
    expect(() =>
      createKnockSessionVerifier({
        baseUrl: "http://example.com",
        environmentId,
      }),
    ).toThrow(KnockConfigurationError);
  });

  it("rejects invalid environment IDs", () => {
    expect(() =>
      createKnockSessionVerifier({
        baseUrl: "http://localhost:3000",
        environmentId: " ",
      }),
    ).toThrow(KnockConfigurationError);
  });

  it("builds the correct environment-specific JWKS URL", () => {
    const verifier = createKnockSessionVerifier({
      baseUrl: "http://localhost:3000",
      environmentId,
    });

    expect(verifier.jwksUrl).toBe(
      `http://localhost:3000/api/v1/public/environments/${environmentId}/jwks`,
    );
  });
});

describe("Knock SDK scope validation", () => {
  it("rejects tokens with unsupported scopes", async () => {
    const baseUrl = await startJwksServer();
    const verifier = createKnockSessionVerifier({
      baseUrl,
      environmentId,
    });

    const token = await createToken({
      scope: "admin:write",
    });

    expect(await verifier.verifyAccessToken(token)).toBeNull();
  });

  it("rejects tokens with duplicate scopes", async () => {
    const baseUrl = await startJwksServer();
    const verifier = createKnockSessionVerifier({
      baseUrl,
      environmentId,
    });

    const token = await createToken({
      scope: "profile:read profile:read",
    });

    expect(await verifier.verifyAccessToken(token)).toBeNull();
  });

  it("rejects non-canonical scope ordering", async () => {
    const baseUrl = await startJwksServer();
    const verifier = createKnockSessionVerifier({
      baseUrl,
      environmentId,
    });

    const token = await createToken({
      scope: "email:read profile:read",
    });

    expect(await verifier.verifyAccessToken(token)).toBeNull();
  });

  it("accepts an empty scope claim", async () => {
    const baseUrl = await startJwksServer();
    const verifier = createKnockSessionVerifier({
      baseUrl,
      environmentId,
    });

    const token = await createToken({ scope: "" });

    expect(await verifier.verifyAccessToken(token)).not.toBeNull();
  });
});