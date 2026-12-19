import { describe, expect, it } from "vitest";
import {
  DEFAULT_OLLAMA_SETTINGS,
  isConfigured,
  loadSettings,
  normalizeBaseUrl,
  OLLAMA_STORAGE_KEY,
  parseSettings,
  saveSettings,
} from "./ollamaSettings";

describe("normalizeBaseUrl", () => {
  it("keeps a good address and drops a trailing slash or path", () => {
    expect(normalizeBaseUrl("http://localhost:11434")).toBe("http://localhost:11434");
    expect(normalizeBaseUrl("http://localhost:11434/")).toBe("http://localhost:11434");
    expect(normalizeBaseUrl("https://ollama.example.com/api/chat")).toBe(
      "https://ollama.example.com",
    );
  });

  it("adds http when no scheme was typed", () => {
    expect(normalizeBaseUrl("localhost:11434")).toBe("http://localhost:11434");
    expect(normalizeBaseUrl("  192.168.1.20:11434 ")).toBe("http://192.168.1.20:11434");
  });

  it("refuses anything that isn't a web address", () => {
    for (const bad of [
      "",
      "   ",
      "ftp://host",
      "javascript:alert(1)",
      "file:///etc/passwd",
      "http://",
    ]) {
      expect(normalizeBaseUrl(bad), bad).toBeNull();
    }
  });
});

describe("isConfigured", () => {
  const on = { enabled: true, baseUrl: "http://localhost:11434", model: "llama3.2:3b" };
  it("needs it turned on, a usable address and a model", () => {
    expect(isConfigured(on)).toBe(true);
    expect(isConfigured({ ...on, enabled: false })).toBe(false);
    expect(isConfigured({ ...on, model: "" })).toBe(false);
    expect(isConfigured({ ...on, baseUrl: "nonsense://x" })).toBe(false);
  });
});

describe("parseSettings", () => {
  it("falls back to the defaults for anything that isn't an object", () => {
    for (const raw of [null, undefined, 5, "x", []]) {
      expect(parseSettings(raw)).toEqual(DEFAULT_OLLAMA_SETTINGS);
    }
  });

  it("repairs odd values instead of failing", () => {
    expect(parseSettings({ enabled: "yes", baseUrl: 5, model: 7 })).toEqual(
      DEFAULT_OLLAMA_SETTINGS,
    );
    expect(parseSettings({ enabled: true, baseUrl: "ftp://x", model: " m " })).toEqual({
      enabled: true,
      baseUrl: "http://localhost:11434",
      model: "m",
    });
  });

  it("keeps good values", () => {
    const good = { enabled: true, baseUrl: "http://10.0.0.5:11434", model: "qwen2.5:7b" };
    expect(parseSettings(good)).toEqual(good);
  });
});

describe("loadSettings and saveSettings", () => {
  const memory = () => {
    const data = new Map<string, string>();
    return {
      data,
      getItem: (k: string) => data.get(k) ?? null,
      setItem: (k: string, v: string) => void data.set(k, v),
    };
  };

  it("round-trips", () => {
    const store = memory();
    const settings = { enabled: true, baseUrl: "http://localhost:11434", model: "llama3.2:3b" };
    saveSettings(settings, store);
    expect(store.data.has(OLLAMA_STORAGE_KEY)).toBe(true);
    expect(loadSettings(store)).toEqual(settings);
  });

  it("is off by default, and survives damaged or missing storage", () => {
    expect(loadSettings(memory())).toEqual(DEFAULT_OLLAMA_SETTINGS);
    const broken = memory();
    broken.data.set(OLLAMA_STORAGE_KEY, "{not json");
    expect(loadSettings(broken)).toEqual(DEFAULT_OLLAMA_SETTINGS);
    expect(() =>
      saveSettings(DEFAULT_OLLAMA_SETTINGS, {
        setItem: () => {
          throw new Error("quota");
        },
      }),
    ).not.toThrow();
  });
});
