import { createServer, type Server } from "node:http";
import { generateKeyPairSync, randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import { SignJWT } from "jose";
import { createKnockNode } from "../src";

const environmentId = "node_sdk_environment";
const issuer = `knock:${environmentId}`;
const { privateKey, publicKey } = generateKeyPairSync("rsa", {
  modulusLength: 2048,
});
const publicJwk = {
  ...publicKey.export({ format: "jwk" }),
  kid: "node-sdk-key",
  alg: "RS256",
  use: "sig",
};
const servers: Server[] = [];

async function startKnockMock(expectedToken: string) {
  const server = createServer((request, response) => {
    if (request.url === `/api/v1/public/environments/${environmentId}/jwks`) {
      response.writeHead(200, {
        "Content-Type": "application/jwk-set+json",
        "Cache-Control": "public, max-age=60",
      });
      response.end(JSON.stringify({ keys: [publicJwk] }));
      return;
    }

    if (
      request.url === `/api/v1/public/environments/${environmentId}/user` &&
      request.headers.authorization === `Bearer ${expectedToken}`
    ) {
      response.writeHead(200, { "Content-Type": "application/json" });
      response.end(
        JSON.stringify({
          user: {
            id: "user_test",
            firstName: "Ada",
            lastName: "Lovelace",
            username: "ada",
            imageUrl: null,
            email: "ada@example.com",
            emailVerified: true,
          },
        }),
      );
      return;
    }

    response.writeHead(404);
    response.end();
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  servers.push(server);
  const address = server.address();
  if (!address || typeof address === "string") {
    throw new Error("Unable to determine local Knock API address.");
  }
  return `http://127.0.0.1:${address.port}`;
}

async function createToken(scope = "profile:read email:read") {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({ sid: randomUUID(), scope })
    .setProtectedHeader({ alg: "RS256", typ: "JWT", kid: "node-sdk-key" })
    .setIssuer(issuer)
    .setAudience(issuer)
    .setSubject("user_test")
    .setIssuedAt(now)
    .setExpirationTime(now + 300)
    .sign(privateKey);
}

afterEach(async () => {
  await Promise.all(
    servers
      .splice(0)
      .map(
        (server) =>
          new Promise<void>((resolve, reject) =>
            server.close((error) => (error ? reject(error) : resolve())),
          ),
      ),
  );
});

describe("@knock/node integration", () => {
  it("verifies JWKS tokens and loads a scoped user profile", async () => {
    const token = await createToken();
    const baseUrl = await startKnockMock(token);
    const sdk = createKnockNode({ baseUrl, environmentId });
    const claims = await sdk.verifyAccessToken(token);

    expect(claims?.sub).toBe("user_test");
    expect(claims && sdk.hasScope(claims, "email:read")).toBe(true);

    const user = await sdk.getUser(token);
    expect(user).toMatchObject({
      id: "user_test",
      email: "ada@example.com",
    });
  });

  it("rejects invalid tokens and tokens without the profile scope", async () => {
    const token = await createToken("email:read");
    const baseUrl = await startKnockMock(token);
    const sdk = createKnockNode({ baseUrl, environmentId });
    expect(await sdk.verifyAccessToken("invalid")).toBeNull();

    await expect(sdk.getUser(token)).rejects.toMatchObject({
      name: "KnockNodeError",
      status: 403,
    });
  });
});
