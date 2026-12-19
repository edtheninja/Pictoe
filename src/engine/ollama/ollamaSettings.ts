/**
 * Where Pictoe finds the person's own Ollama, and which model to ask. Kept on this device only
 * (localStorage); nothing here is ever sent anywhere. Off until the person turns it on.
 */

export type OllamaSettings = {
  /** Whether the Intent Bar offers "Ask AI". */
  enabled: boolean;
  /** Where Ollama listens. The default is its own default address. */
  baseUrl: string;
  /** The model to ask, as Ollama names it ("llama3.2:3b"). Empty until one is chosen. */
  model: string;
};

export const DEFAULT_OLLAMA_URL = "http://localhost:11434";
export const OLLAMA_STORAGE_KEY = "pictoe.ollama.v1";

export const DEFAULT_OLLAMA_SETTINGS: OllamaSettings = {
  enabled: false,
  baseUrl: DEFAULT_OLLAMA_URL,
  model: "",
};

/**
 * Tidies an address a person typed into one the client can use: http or https only, no path, no
 * trailing slash. Gives null for anything that is not a web address.
 */
export function normalizeBaseUrl(input: string): string | null {
  const text = input.trim();
  if (!text) return null;
  try {
    const url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `http://${text}`);
    if (url.protocol !== "http:" && url.protocol !== "https:") return null;
    if (!url.hostname) return null;
    return `${url.protocol}//${url.host}`;
  } catch {
    return null;
  }
}

/** Whether Ask AI can run: it is on, the address is usable and a model is chosen. */
export function isConfigured(settings: OllamaSettings): boolean {
  return settings.enabled && normalizeBaseUrl(settings.baseUrl) !== null && settings.model !== "";
}

/** Reads saved settings, repairing anything odd (a hand-edited or older value) rather than failing. */
export function parseSettings(raw: unknown): OllamaSettings {
  if (!raw || typeof raw !== "object") return DEFAULT_OLLAMA_SETTINGS;
  const r = raw as { enabled?: unknown; baseUrl?: unknown; model?: unknown };
  const baseUrl =
    typeof r.baseUrl === "string"
      ? (normalizeBaseUrl(r.baseUrl) ?? DEFAULT_OLLAMA_URL)
      : DEFAULT_OLLAMA_URL;
  return {
    enabled: r.enabled === true,
    baseUrl,
    model: typeof r.model === "string" ? r.model.trim().slice(0, 200) : "",
  };
}

export function loadSettings(
  storage: Pick<Storage, "getItem"> | undefined = safeStorage(),
): OllamaSettings {
  try {
    const text = storage?.getItem(OLLAMA_STORAGE_KEY);
    return text ? parseSettings(JSON.parse(text)) : DEFAULT_OLLAMA_SETTINGS;
  } catch {
    return DEFAULT_OLLAMA_SETTINGS;
  }
}

export function saveSettings(
  settings: OllamaSettings,
  storage: Pick<Storage, "setItem"> | undefined = safeStorage(),
): void {
  try {
    storage?.setItem(OLLAMA_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // A browser that won't store it (a private window) just forgets the choice at the end of the visit.
  }
}

function safeStorage(): Storage | undefined {
  try {
    return typeof localStorage === "undefined" ? undefined : localStorage;
  } catch {
    return undefined;
  }
}
