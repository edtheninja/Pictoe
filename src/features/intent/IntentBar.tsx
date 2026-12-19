import { Sparkles, WifiOff } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  parseIntent,
  analysisSuggestion,
  type CloudIntent,
  type IntentSuggestion,
} from "./parseIntent";
import { routeCloudIntent } from "./cloudRoute";
import { askForIntent } from "./aiIntent";
import { OllamaSettings } from "@/features/ollama/OllamaSettings";
import { useOllama } from "@/features/ollama/useOllama";
import { CloudSubject } from "@/features/cloud/CloudSubject";
import { useCloudCutout } from "@/features/cloud/CloudCutoutContext";
import { useEditor } from "@/state/editor/EditorContext";
import type { AdjustmentKey } from "@/types/editor";

const EXAMPLES = ["Make the sky dramatic", "Warm the image slightly", "Make the subject stand out"];

export function IntentBar() {
  const { state, isEdited, setAdjustment, beginInteraction, endInteraction, cancelInteraction } =
    useEditor();
  const [value, setValue] = useState("");
  const [suggestions, setSuggestions] = useState<IntentSuggestion[] | null>(null);
  const [cloudOnly, setCloudOnly] = useState<CloudIntent | null>(null);
  const ollama = useOllama();
  const [showAiSettings, setShowAiSettings] = useState(false);
  const [asking, setAsking] = useState(false);
  const [aiMessage, setAiMessage] = useState<string | null>(null);
  const asked = useRef<AbortController | null>(null);
  const cloud = useCloudCutout();
  const route = cloudOnly ? routeCloudIntent(cloudOnly.operation, cloud.availability) : null;
  // Cut-outs that came from the cloud, to notice when the one asked for here arrives.
  const cloudAreas = state.maskLayers.filter((l) => l.origin?.kind === "cloud");
  const cloudAreasAtRequest = useRef(cloudAreas.length);
  const [previewing, setPreviewing] = useState<string | null>(null);
  const isPreviewingRef = useRef(false);
  isPreviewingRef.current = previewing !== null;

  // Don't leave an uncommitted preview live if this panel closes mid-preview
  // (e.g. the user switches tools without hitting Apply or Dismiss).
  useEffect(() => {
    return () => {
      if (isPreviewingRef.current) cancelInteraction();
      asked.current?.abort();
    };
  }, [cancelInteraction]);

  // Proactively suggest a fix based on the image itself, before the user
  // types anything — but only if nothing's been edited yet, so this doesn't
  // keep nagging after the user has already acted (including via this exact
  // suggestion).
  useEffect(() => {
    if (!state.analysis || isEdited) return;
    const auto = analysisSuggestion(state.analysis);
    if (auto) setSuggestions([auto]);
  }, [state.analysis, isEdited]);

  /** Asks the person's own Ollama. It only suggests: the result is listed like any other suggestion. */
  const ask = async (text: string) => {
    if (previewing) {
      cancelInteraction();
      setPreviewing(null);
    }
    asked.current?.abort();
    const controller = new AbortController();
    asked.current = controller;
    setAsking(true);
    setAiMessage(null);
    setCloudOnly(null);
    const result = await askForIntent(text, state.analysis, ollama.settings, {
      signal: controller.signal,
    });
    if (controller.signal.aborted) return; // cancelled, or a newer question replaced this one
    setAsking(false);
    if (result.ok) {
      setSuggestions(result.suggestions);
      if (result.suggestions.length === 0) {
        setAiMessage(
          "The model didn't suggest any changes for that. Try describing the look you want.",
        );
      }
    } else {
      setSuggestions(null);
      setAiMessage(result.message);
    }
  };

  const cancelAsk = () => {
    asked.current?.abort();
    setAsking(false);
  };

  const run = (text: string) => {
    cancelAsk();
    setAiMessage(null);
    if (previewing) {
      cancelInteraction();
      setPreviewing(null);
    }
    const result = parseIntent(text, state.analysis);
    setSuggestions(result.suggestions);
    setCloudOnly(result.cloudOnly);
    cloudAreasAtRequest.current = cloudAreas.length;
  };

  const togglePreview = (s: IntentSuggestion) => {
    if (previewing === s.label) {
      cancelInteraction();
      setPreviewing(null);
      return;
    }
    if (previewing) cancelInteraction();
    beginInteraction();
    for (const [key, val] of Object.entries(s.patch)) {
      setAdjustment(key as AdjustmentKey, val as number);
    }
    setPreviewing(s.label);
  };

  const apply = (s: IntentSuggestion) => {
    if (previewing !== s.label) {
      // Applied without previewing first — apply the patch in one step.
      beginInteraction();
      for (const [key, val] of Object.entries(s.patch)) {
        setAdjustment(key as AdjustmentKey, val as number);
      }
    }
    endInteraction();
    setPreviewing(null);
    setSuggestions(null);
    setValue("");
  };

  const dismiss = (s: IntentSuggestion) => {
    if (previewing === s.label) {
      cancelInteraction();
      setPreviewing(null);
    }
    setSuggestions((prev) => prev?.filter((x) => x !== s) ?? null);
  };

  return (
    <div className="min-w-0">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          run(value);
        }}
        className="flex items-center gap-sm rounded-lg border border-border bg-canvas px-md py-2 focus-within:border-accent/60"
      >
        <Sparkles className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
        <input
          value={value}
          onChange={(e) => setValue(e.target.value)}
          placeholder="What would you like to change?"
          aria-label="Describe the change you want"
          className="min-w-0 flex-1 bg-transparent text-[14px] text-text-primary placeholder:text-text-muted focus:outline-none"
        />
        <button
          type="submit"
          className="shrink-0 rounded-md px-sm py-1 text-[12px] text-text-secondary transition-colors duration-150 hover:text-accent"
        >
          Suggest
        </button>
        {ollama.configured && (
          <button
            type="button"
            onClick={() => void ask(value)}
            disabled={asking}
            className="shrink-0 rounded-md border border-border px-sm py-1 text-[12px] text-text-secondary transition-colors duration-150 hover:border-accent/60 hover:text-accent disabled:opacity-50"
          >
            Ask AI
          </button>
        )}
      </form>

      {asking && (
        <div className="mt-sm flex items-center justify-between gap-sm text-[12px] text-text-muted">
          <p role="status">Asking {ollama.settings.model}…</p>
          <button
            type="button"
            onClick={cancelAsk}
            className="rounded-md px-sm py-1 text-text-secondary transition-colors hover:text-text-primary"
          >
            Cancel
          </button>
        </div>
      )}

      {aiMessage && (
        <p role="status" className="mt-sm text-[13px] text-text-secondary">
          {aiMessage}
        </p>
      )}

      {!suggestions && !cloudOnly && (
        <div className="mt-sm flex flex-wrap gap-xs">
          {EXAMPLES.map((ex) => (
            <button
              key={ex}
              type="button"
              onClick={() => {
                setValue(ex);
                run(ex);
              }}
              className="rounded-full border border-border px-md py-1 text-[12px] text-text-muted transition-colors duration-150 hover:border-border-strong hover:text-text-secondary"
            >
              {ex}
            </button>
          ))}
        </div>
      )}

      {cloudOnly && route === "run" && (
        <div className="mt-sm flex flex-col gap-sm rounded-md border border-border bg-surface-elevated px-md py-sm">
          <div className="flex items-start gap-sm">
            <Sparkles className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
            <div>
              <p className="text-[13px] text-text-primary">{cloudOnly.label}</p>
              <p className="text-[12px] leading-relaxed text-text-muted">
                This runs online. Pictoe sends a reduced copy of your photo to its cloud service,
                and only after you agree. The result is added as a new area you can adjust or
                delete.
              </p>
            </div>
          </div>
          <CloudSubject />
          {cloudAreas.length > cloudAreasAtRequest.current && (
            <p role="status" className="text-[12px] text-accent">
              Done. The subject is now an area called {cloudAreas[cloudAreas.length - 1]!.name} in
              Local, where you can adjust or delete it.
            </p>
          )}
        </div>
      )}

      {cloudOnly && route === "offline" && (
        <div className="mt-sm flex items-start gap-sm rounded-md border border-border bg-surface-elevated px-md py-sm">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
          <p className="text-[13px] text-text-secondary">
            <span className="text-text-primary">{cloudOnly.label}</span> needs an internet
            connection. Everything else works as usual.
          </p>
        </div>
      )}

      {cloudOnly && route === "unavailable" && (
        <div className="mt-sm flex items-start gap-sm rounded-md border border-border bg-surface-elevated px-md py-sm">
          <WifiOff className="mt-0.5 h-4 w-4 shrink-0 text-text-muted" aria-hidden="true" />
          <p className="text-[13px] text-text-secondary">
            <span className="text-text-primary">{cloudOnly.label}</span> runs online and isn't
            available yet. Your current edits remain safe.
          </p>
        </div>
      )}

      {suggestions && suggestions.length === 0 && !cloudOnly && !aiMessage && (
        <p className="mt-sm text-[13px] text-text-muted">
          Pictoe didn't recognise that yet. Try words like brighter, warmer, dramatic or sharper.
          {ollama.configured && " Or press Ask AI to describe it in your own words."}
        </p>
      )}

      {suggestions && suggestions.length > 0 && (
        <ul className="mt-sm flex flex-col gap-xs">
          {suggestions.map((s) => {
            const active = previewing === s.label;
            return (
              <li
                key={s.label}
                className={`flex flex-wrap items-center justify-between gap-sm rounded-md border px-md py-sm transition-colors duration-150 ${active ? "border-accent bg-accent/5" : "border-border bg-surface-elevated"}`}
              >
                <button
                  type="button"
                  onClick={() => togglePreview(s)}
                  className="min-w-0 flex-1 text-left"
                >
                  <p className="text-[13px] text-text-primary">{s.label}</p>
                  <p className="text-[12px] text-text-muted">{s.description}</p>
                  {s.aiModel && (
                    <p className="text-[11px] text-text-muted">Suggested by {s.aiModel}</p>
                  )}
                  {active && (
                    <p className="mt-1 text-[11px] text-accent">Previewing — tap again to stop</p>
                  )}
                </button>
                <div className="flex shrink-0 gap-xs">
                  <button
                    type="button"
                    onClick={() => dismiss(s)}
                    className="rounded-md px-sm py-1 text-[12px] text-text-muted transition-colors hover:text-text-secondary"
                  >
                    Dismiss
                  </button>
                  <button
                    type="button"
                    onClick={() => apply(s)}
                    className="rounded-md bg-accent px-md py-1 text-[12px] font-medium text-accent-foreground transition-colors duration-150 hover:bg-accent-strong"
                  >
                    Apply
                  </button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      <button
        type="button"
        onClick={() => setShowAiSettings((open) => !open)}
        aria-expanded={showAiSettings}
        className="mt-sm text-[12px] text-text-muted transition-colors hover:text-text-secondary"
      >
        Local AI (Ollama){ollama.configured ? " · on" : ""}
      </button>
      {showAiSettings && <OllamaSettings ollama={ollama} />}
    </div>
  );
}
