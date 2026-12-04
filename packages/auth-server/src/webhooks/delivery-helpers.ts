import { isIP } from "node:net";

const MAX_ATTEMPTS = 8;
const MAX_RETRY_DELAY_MS = 60 * 60 * 1000;

function ipv4ToNumber(address: string): number | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;

  let result = 0;

  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    result = (result * 256 + value) >>> 0;
  }

  return result >>> 0;
}

function inIpv4Range(address: number, base: string, prefix: number): boolean {
  const baseNumber = ipv4ToNumber(base);
  if (baseNumber === null) return true;

  const mask = prefix === 0 ? 0 : (0xffffffff << (32 - prefix)) >>> 0;
  return (address & mask) === (baseNumber & mask);
}

/**
 * Accept only globally routable unicast addresses.
 * Reject private, special-use, reserved and transition ranges.
 */
export function isPublicIpAddress(address: string): boolean {
  const family = isIP(address);

  if (family === 4) {
    const value = ipv4ToNumber(address);
    if (value === null) return false;

    const blocked: Array<[string, number]> = [
      ["0.0.0.0", 8],
      ["10.0.0.0", 8],
      ["100.64.0.0", 10],
      ["127.0.0.0", 8],
      ["169.254.0.0", 16],
      ["172.16.0.0", 12],
      ["192.0.0.0", 24],
      ["192.0.2.0", 24],
      ["192.88.99.0", 24],
      ["192.168.0.0", 16],
      ["198.18.0.0", 15],
      ["198.51.100.0", 24],
      ["203.0.113.0", 24],
      ["224.0.0.0", 4],
      ["240.0.0.0", 4],
    ];

    return !blocked.some(([base, prefix]) =>
      inIpv4Range(value, base, prefix),
    );
  }

  if (family === 6) {
    const normalized = address.toLowerCase().split("%")[0] ?? "";

    // Reject unspecified, loopback, mapped/compatible, and special-use ranges.
    if (
      normalized.startsWith("::") ||
      normalized.startsWith("2001:db8:") ||
      normalized.startsWith("2001:0:") ||
      normalized.startsWith("2001:10:") ||
      normalized.startsWith("2001:20:") ||
      normalized.startsWith("2002:") ||
      normalized.startsWith("3fff:")
    ) {
      return false;
    }

    // Global unicast allocation: 2000::/3.
    const first = Number.parseInt(normalized.split(":")[0] || "0", 16);
    return first >= 0x2000 && first <= 0x3fff;
  }

  return false;
}

export function computeWebhookRetryDelay(
  attempt: number,
  randomValue = Math.random(),
): number {
  const safeAttempt = Math.max(1, Math.min(MAX_ATTEMPTS, Math.floor(attempt)));
  const base = Math.min(1000 * 2 ** safeAttempt, MAX_RETRY_DELAY_MS);
  const jitter = Math.max(0, Math.min(1, randomValue)) * 1000;
  return Math.min(base + jitter, MAX_RETRY_DELAY_MS);
}

export function shouldRetryWebhookStatus(status: number): boolean {
  return status === 408 || status === 425 || status === 429 ||
    (status >= 500 && status <= 599);
}
