import { describe, expect, it } from "vitest";
import { normalizeBaseUrl } from "./config";

describe("normalizeBaseUrl", () => {
  it("accepts https and a local http server, and tidies the result", () => {
    expect(normalizeBaseUrl("https://api.pictoe.example")).toBe("https://api.pictoe.example");
    expect(normalizeBaseUrl(" https://api.pictoe.example/ ")).toBe("https://api.pictoe.example");
    expect(normalizeBaseUrl("https://pictoe.example/gateway//")).toBe(
      "https://pictoe.example/gateway",
    );
    expect(normalizeBaseUrl("http://localhost:8787")).toBe("http://localhost:8787");
    expect(normalizeBaseUrl("http://127.0.0.1:8787/")).toBe("http://127.0.0.1:8787");
    expect(normalizeBaseUrl("http://[::1]:8787")).toBe("http://[::1]:8787");
  });

  it("drops a query and a fragment", () => {
    expect(normalizeBaseUrl("https://a.example/x?key=1#top")).toBe("https://a.example/x");
  });

  it("means no cloud when unset, empty or unusable", () => {
    for (const bad of [
      undefined,
      null,
      "",
      "   ",
      "not a url",
      "ftp://a.example",
      "javascript:alert(1)",
      "//a.example",
      "https://user:pass@a.example",
      "http://a.example", // a photo must not travel in the clear to another host
      "http://192.168.1.5:8787",
    ]) {
      expect(normalizeBaseUrl(bad), String(bad)).toBeNull();
    }
  });
});
