import { createHash } from "node:crypto";
import {
  SAML,
  ValidateInResponseTo,
  type CacheProvider,
} from "@node-saml/node-saml";
import { getRedisClient } from "@knock/auth-server";

const REQUEST_TTL_MS = 5 * 60 * 1000;
const CACHE_PREFIX = "knock:saml-validation:v1:";

function redisKey(key: string) {
  const hash = createHash("sha256").update(key, "utf8").digest("hex");
  return `${CACHE_PREFIX}${hash}`;
}

async function connectedRedis() {
  const redis = getRedisClient();
  if (redis.status === "wait") await redis.connect();
  return redis;
}

const cacheProvider: CacheProvider = {
  async saveAsync(key, value) {
    const redis = await connectedRedis();
    const createdAt = Date.now();
    const result = await redis.set(
      redisKey(key),
      value,
      "PX",
      REQUEST_TTL_MS,
      "NX",
    );

    return result === "OK" ? { value, createdAt } : null;
  },
  async getAsync(key) {
    const redis = await connectedRedis();
    return redis.get(redisKey(key));
  },
  async removeAsync(key) {
    if (!key) return null;
    const redis = await connectedRedis();
    return redis.getdel(redisKey(key));
  },
  async consumeAsync(key) {
    if (!key) return null;
    const redis = await connectedRedis();
    return redis.getdel(redisKey(key));
  },
  async saveIfAbsentAsync(key, value, expiresAtMs) {
    const redis = await connectedRedis();
    const ttl = Math.max(1, expiresAtMs - Date.now());
    const result = await redis.set(redisKey(key), value, "PX", ttl, "NX");
    return result === "OK";
  },
};

export function createOrganizationSamlClient(input: {
  organizationId: string;
  idpIssuer: string;
  entryPoint: string;
  certificate: string;
  callbackUrl: string;
}) {
  const serviceProviderIssuer = organizationSamlIssuer(input.organizationId);

  return new SAML({
    entryPoint: input.entryPoint,
    issuer: serviceProviderIssuer,
    callbackUrl: input.callbackUrl,
    idpIssuer: input.idpIssuer,
    idpCert: input.certificate,
    audience: serviceProviderIssuer,
    validateInResponseTo: ValidateInResponseTo.always,
    rejectReplayedAssertions: true,
    cacheProvider,
    requestIdExpirationPeriodMs: REQUEST_TTL_MS,
    acceptedClockSkewMs: 3_000,
    maxAssertionAgeMs: REQUEST_TTL_MS,
    wantAssertionsSigned: true,
    wantAuthnResponseSigned: false,
    disableRequestedAuthnContext: true,
    signatureAlgorithm: "sha256",
    digestAlgorithm: "sha256",
  });
}

export function organizationSamlIssuer(organizationId: string) {
  return `urn:knock:sso:${organizationId}`;
}
