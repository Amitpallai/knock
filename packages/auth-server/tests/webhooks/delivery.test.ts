import { describe, expect, it } from "vitest";
import {
  computeWebhookRetryDelay,
  isPublicIpAddress,
  shouldRetryWebhookStatus,
} from "../../src/webhooks/delivery-helpers";

describe("webhook delivery safety helpers", () => {
  it("accepts public IPv4 addresses", () => {
    expect(isPublicIpAddress("8.8.8.8")).toBe(true);
    expect(isPublicIpAddress("1.1.1.1")).toBe(true);
  });

  it("rejects private, loopback, link-local and reserved IPv4 ranges", () => {
    for (const address of [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "192.168.1.1",
      "192.0.2.1",
      "198.18.0.1",
      "203.0.113.1",
      "224.0.0.1",
      "240.0.0.1",
    ]) {
      expect(isPublicIpAddress(address), address).toBe(false);
    }
  });

  it("accepts global IPv6 unicast and rejects local or transition ranges", () => {
    expect(isPublicIpAddress("2606:4700:4700::1111")).toBe(true);
    expect(isPublicIpAddress("2001:4860:4860::8888")).toBe(true);
    expect(isPublicIpAddress("::1")).toBe(false);
    expect(isPublicIpAddress("fe80::1")).toBe(false);
    expect(isPublicIpAddress("fc00::1")).toBe(false);
    expect(isPublicIpAddress("::ffff:127.0.0.1")).toBe(false);
  });

  it("fails closed for malformed addresses", () => {
    expect(isPublicIpAddress("not-an-ip")).toBe(false);
    expect(isPublicIpAddress("999.1.1.1")).toBe(false);
  });

  it("retries only timeout, rate-limit and server-error responses", () => {
    expect(shouldRetryWebhookStatus(408)).toBe(true);
    expect(shouldRetryWebhookStatus(425)).toBe(true);
    expect(shouldRetryWebhookStatus(429)).toBe(true);
    expect(shouldRetryWebhookStatus(500)).toBe(true);
    expect(shouldRetryWebhookStatus(503)).toBe(true);
    expect(shouldRetryWebhookStatus(301)).toBe(false);
    expect(shouldRetryWebhookStatus(400)).toBe(false);
    expect(shouldRetryWebhookStatus(404)).toBe(false);
  });

  it("uses bounded exponential retry delay with jitter", () => {
    expect(computeWebhookRetryDelay(1, 0)).toBe(2000);
    expect(computeWebhookRetryDelay(2, 0.5)).toBe(4500);
    expect(computeWebhookRetryDelay(8, 1)).toBe(257000);
    expect(computeWebhookRetryDelay(100, 1)).toBe(257000);
  });
});
