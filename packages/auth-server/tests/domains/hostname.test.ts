import { describe, expect, it } from "vitest";
import { isPublicDnsHostname } from "../../src/domains/hostname";

describe("isPublicDnsHostname", () => {
  it("accepts public domain names", () => {
    expect(isPublicDnsHostname("example.com")).toBe(true);
    expect(isPublicDnsHostname("auth.example.com")).toBe(true);
    expect(isPublicDnsHostname("my-app.co.in")).toBe(true);
  });

  it("normalizes case and surrounding whitespace", () => {
    expect(isPublicDnsHostname("  AUTH.Example.COM  ")).toBe(true);
  });

  it("accepts a trailing DNS root dot", () => {
    expect(isPublicDnsHostname("example.com.")).toBe(true);
  });

  it("rejects empty hostnames", () => {
    expect(isPublicDnsHostname("")).toBe(false);
    expect(isPublicDnsHostname("   ")).toBe(false);
  });

  it("rejects IPv4 and IPv6 addresses", () => {
    expect(isPublicDnsHostname("127.0.0.1")).toBe(false);
    expect(isPublicDnsHostname("192.168.1.1")).toBe(false);
    expect(isPublicDnsHostname("::1")).toBe(false);
  });

  it("rejects localhost and reserved suffixes", () => {
    for (const hostname of [
      "localhost",
      "app.localhost",
      "example.test",
      "app.invalid",
      "example.example",
      "printer.local",
      "service.internal",
      "hidden.onion",
    ]) {
      expect(isPublicDnsHostname(hostname)).toBe(false);
    }
  });

  it("does not reject public domains containing reserved words elsewhere", () => {
    expect(isPublicDnsHostname("test-example.com")).toBe(true);
    expect(isPublicDnsHostname("local.example.com")).toBe(true);
  });
});