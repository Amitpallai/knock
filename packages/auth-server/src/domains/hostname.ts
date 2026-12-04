import { isIP } from "node:net";

const RESERVED_SUFFIXES = [
  "localhost",
  "test",
  "invalid",
  "example",
  "local",
  "internal",
  "onion",
] as const;

export function isPublicDnsHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.$/, "");

  if (!normalized || isIP(normalized)) {
    return false;
  }

  if (normalized === "localhost") {
    return false;
  }

  return !RESERVED_SUFFIXES.some(
    (suffix) =>
      normalized === suffix || normalized.endsWith(`.${suffix}`),
  );
}