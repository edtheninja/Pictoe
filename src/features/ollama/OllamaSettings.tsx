import { useId } from "react";
import { useOllama } from "./useOllama";

type Ollama = ReturnType<typeof useOllama>;

/**
 * The person's own Ollama, switched on here. Off by default. It says plainly what is sent (their
 * words and a few numbers about the photo's tones, to the address they give) and what isn't (the photo).
 */
export function OllamaSettings({ ollama }: { ollama: Ollama }) {
  const { settings, update, connection, check, addressOk } = ollama;
  const ids = { url: useId(), model: useId() };
  const models = connection.status === "ok" ? connection.models : [];

  return (
    <div className="mt-sm flex flex-col gap-sm rounded-md border border-border bg-surface-elevated px-md py-sm">
      <label className="flex items-start gap-sm text-[13px] text-text-primary">
        <input
          type="checkbox"
          checked={settings.enabled}
          onChange={(e) => {
            update({ enabled: e.target.checked });
            if (e.target.checked) void check({ ...settings, enabled: true });
          }}
          className="mt-1"
        />
        <span>
          Ask a local AI (Ollama) when I describe a change
          <span className="block text-[12px] text-text-muted">
            Pictoe sends only your words and a few numbers about the photo's brightness and colour
            to the address below. The photo itself is never sent. You still preview a suggestion and
            approve it before anything changes.
          </span>
        </span>
      </label>

      {settings.enabled && (
        <>
          <div className="flex flex-col gap-xs">
            <label htmlFor={ids.url} className="text-[12px] text-text-secondary">
              Ollama address
            </label>
            <div className="flex gap-xs">
              <input
                id={ids.url}
                value={settings.baseUrl}
                onChange={(e) => update({ baseUrl: e.target.value })}
                onBlur={() => addressOk && void check(settings)}
                inputMode="url"
                spellCheck={false}
                aria-invalid={!addressOk}
                className="min-w-0 flex-1 rounded-md border border-border bg-canvas px-sm py-1 text-[13px] text-text-primary focus:border-accent/60 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => void check(settings)}
                disabled={!addressOk || connection.status === "checking"}
                className="shrink-0 rounded-md border border-border px-sm py-1 text-[12px] text-text-secondary transition-colors hover:border-border-strong hover:text-text-primary disabled:opacity-50"
              >
                {connection.status === "checking" ? "Checking…" : "Check connection"}
              </button>
            </div>
            {!addressOk && (
              <p role="alert" className="text-[12px] text-text-secondary">
                That doesn't look like an address. Ollama is usually at http://localhost:11434.
              </p>
            )}
          </div>

          {connection.status === "failed" && (
            <p role="alert" className="text-[12px] text-text-secondary">
              {connection.message}
            </p>
          )}

          {connection.status === "ok" && models.length === 0 && (
            <p role="status" className="text-[12px] text-text-secondary">
              Connected, but Ollama has no models yet. Get one with, for example: ollama pull
              llama3.2:3b
            </p>
          )}

          {models.length > 0 && (
            <div className="flex flex-col gap-xs">
              <label htmlFor={ids.model} className="text-[12px] text-text-secondary">
                Model
              </label>
              <select
                id={ids.model}
                value={settings.model}
                onChange={(e) => update({ model: e.target.value })}
                className="rounded-md border border-border bg-canvas px-sm py-1 text-[13px] text-text-primary focus:border-accent/60 focus:outline-none"
              >
                {models.map((name) => (
                  <option key={name} value={name}>
                    {name}
                  </option>
                ))}
              </select>
              <p role="status" className="text-[12px] text-text-muted">
                Connected. Ask AI is ready in the box above.
              </p>
            </div>
          )}
        </>
      )}
    </div>
  );
}
