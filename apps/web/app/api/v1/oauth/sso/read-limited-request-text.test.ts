import { describe, expect, it } from "vitest";
import { readLimitedRequestText } from "@/lib/read-limited-request-text";

describe("readLimitedRequestText", () => {
  it("reads a body up to the configured byte limit", async () => {
    const request = new Request("https://knock.example/sso", {
      method: "POST",
      body: "abcd",
    });

    await expect(readLimitedRequestText(request, 4)).resolves.toBe("abcd");
  });

  it("rejects oversized streamed bodies without relying on content-length", async () => {
    const request = new Request("https://knock.example/sso", {
      method: "POST",
      body: "abcde",
    });

    await expect(readLimitedRequestText(request, 4)).resolves.toBeNull();
  });

  it("rejects an oversized declared content length before reading", async () => {
    const request = new Request("https://knock.example/sso", {
      method: "POST",
      headers: { "content-length": "5" },
      body: "a",
    });

    await expect(readLimitedRequestText(request, 4)).resolves.toBeNull();
  });
});
