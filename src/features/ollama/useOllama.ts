import { useCallback, useEffect, useRef, useState } from "react";
import { listModels, OllamaError } from "@/engine/ollama/ollamaClient";
import {
  isConfigured,
  loadSettings,
  normalizeBaseUrl,
  saveSettings,
  type OllamaSettings,
} from "@/engine/ollama/ollamaSettings";

export type ConnectionState =
  | { status: "idle" }
  | { status: "checking" }
  | { status: "ok"; models: string[] }
  | { status: "failed"; message: string };

/** The person's Ollama settings (kept on this device) and a way to check the connection. */
export function useOllama() {
  const [settings, setSettings] = useState<OllamaSettings>(() => loadSettings());
  const [connection, setConnection] = useState<ConnectionState>({ status: "idle" });
  const checking = useRef<AbortController | null>(null);

  const update = useCallback((patch: Partial<OllamaSettings>) => {
    setSettings((current) => {
      const next = { ...current, ...patch };
      saveSettings(next);
      return next;
    });
  }, []);

  /** Asks Ollama which models it has. Picks the saved model if it's there, else the first one. */
  const check = useCallback(async (current: OllamaSettings) => {
    checking.current?.abort();
    const controller = new AbortController();
    checking.current = controller;
    setConnection({ status: "checking" });
    try {
      const models = await listModels(current, { signal: controller.signal, timeoutMs: 8000 });
      if (controller.signal.aborted) return;
      setConnection({ status: "ok", models });
      setSettings((s) => {
        if (s.model && models.includes(s.model)) return s;
        const next = { ...s, model: models[0] ?? "" };
        saveSettings(next);
        return next;
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      setConnection({
        status: "failed",
        message: error instanceof OllamaError ? error.message : "Pictoe couldn't reach Ollama.",
      });
    }
  }, []);

  useEffect(() => () => checking.current?.abort(), []);

  return {
    settings,
    update,
    connection,
    check,
    configured: isConfigured(settings),
    addressOk: normalizeBaseUrl(settings.baseUrl) !== null,
  };
}
