/**
 * "Ask AI": turns a free-form request ("make it feel like a rainy evening") into the same kind of
 * suggestion the rule-based parser gives, using the person's own Ollama. The contract is the
 * Intent Bar's usual one: the AI SUGGESTS, the person previews and approves, nothing is applied
 * silently. So nothing a model says is trusted: it is asked for JSON of a fixed shape, and what
 * comes back is checked, restricted to known sliders and clamped to their ranges before it is
 * shown as a suggestion.
 *
 * Only the person's words and a few numbers about the photo's tones go to the model. The photo is
 * never sent.
 */
import { chatJson, OllamaError, type OllamaCallOptions } from "@/engine/ollama/ollamaClient";
import type { OllamaSettings } from "@/engine/ollama/ollamaSettings";
import { ADJUSTMENT_DEFS, type AdjustmentKey, type ImageAnalysis } from "@/types/editor";
import type { IntentSuggestion } from "./parseIntent";

/** The sliders a model may suggest: light, colour and detail. (Not the colour mixer or grading.) */
const GROUPS = new Set(["light", "color", "detail"]);
export const AI_ADJUSTMENTS = ADJUSTMENT_DEFS.filter((def) => GROUPS.has(def.group));
const BY_KEY = new Map(AI_ADJUSTMENTS.map((def) => [def.key as string, def]));

export const MAX_AI_SUGGESTIONS = 3;
export const MAX_REQUEST_LENGTH = 300;
const MAX_LABEL = 40;
const MAX_DESCRIPTION = 160;

/** The JSON schema Ollama is asked to produce: up to three suggestions, each a set of slider values. */
export function intentSchema(): object {
  const adjustments = Object.fromEntries(
    AI_ADJUSTMENTS.map((def) => [def.key, { type: "number", minimum: def.min, maximum: def.max }]),
  );
  return {
    type: "object",
    properties: {
      suggestions: {
        type: "array",
        maxItems: MAX_AI_SUGGESTIONS,
        items: {
          type: "object",
          properties: {
            label: { type: "string" },
            description: { type: "string" },
            adjustments: { type: "object", properties: adjustments, additionalProperties: false },
          },
          required: ["label", "description", "adjustments"],
        },
      },
    },
    required: ["suggestions"],
  };
}

/** The photo's tones in a few plain words and numbers, for the model to take into account. */
export function describeAnalysis(analysis: ImageAnalysis | null): string {
  if (!analysis) return "";
  const tone =
    analysis.avgLuminance < 70 ? "dark" : analysis.avgLuminance > 185 ? "bright" : "balanced";
  const warmth =
    analysis.warmthBias > 0.1
      ? "leans warm"
      : analysis.warmthBias < -0.1
        ? "leans cool"
        : "neutral in colour";
  const pct = (fraction: number) => Math.round(fraction * 100);
  return (
    `About this photo: average brightness ${Math.round(analysis.avgLuminance)} of 255 (${tone}); ` +
    `about ${pct(analysis.shadowClipPct)}% is crushed to black and ${pct(analysis.highlightClipPct)}% is blown to white; ` +
    `its tonal range is ${Math.round(analysis.contrastRange)} of 255; it is ${warmth}.`
  );
}

export function buildIntentPrompt(
  request: string,
  analysis: ImageAnalysis | null,
): { system: string; user: string } {
  const sliders = AI_ADJUSTMENTS.map((d) => `- ${d.key} (${d.label}, ${d.min} to ${d.max})`).join(
    "\n",
  );
  const system = [
    "You are the editing assistant inside Pictoe, a photo editor.",
    "The person describes a change they want. Reply with up to 3 different ways to make it, as changes to the photo's sliders. Reply with JSON only.",
    "Each suggestion has a short label (2 to 4 words), a one-sentence description, and adjustments: only the sliders that need to change, as numbers. 0 means unchanged.",
    "Sliders you may use:",
    sliders,
    "Use modest values: most changes are between 5 and 40 either way; go beyond that only for a strong request. Never invent sliders.",
    "If the request is not about changing how the photo looks, reply with an empty suggestions list.",
  ].join("\n");
  const facts = describeAnalysis(analysis);
  const user = `Request: ${JSON.stringify(request)}${facts ? `\n${facts}` : ""}`;
  return { system, user };
}

const clean = (value: unknown, max: number): string =>
  typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, max) : "";

/**
 * Turns whatever a model answered into suggestions that are safe to show: only known sliders, only
 * numbers, each clamped to its range and rounded, no-ops dropped, labels short and distinct, at
 * most three. Anything else is ignored, so a confused or hostile answer can't do more than propose a
 * valid (and previewable, and refusable) edit.
 */
export function validateSuggestions(raw: unknown, model?: string): IntentSuggestion[] {
  const list = Array.isArray(raw) ? raw : (raw as { suggestions?: unknown } | null)?.suggestions;
  if (!Array.isArray(list)) return [];
  const used = new Set<string>();
  const out: IntentSuggestion[] = [];
  for (const item of list) {
    if (out.length >= MAX_AI_SUGGESTIONS) break;
    if (!item || typeof item !== "object") continue;
    const entry = item as { label?: unknown; description?: unknown; adjustments?: unknown };
    const given = entry.adjustments;
    if (!given || typeof given !== "object" || Array.isArray(given)) continue;

    const patch: Partial<Record<AdjustmentKey, number>> = {};
    for (const [key, value] of Object.entries(given)) {
      const def = BY_KEY.get(key);
      if (!def || typeof value !== "number" || !Number.isFinite(value)) continue;
      const clamped = Math.round(Math.min(def.max, Math.max(def.min, value)));
      if (clamped !== 0) patch[def.key] = clamped;
    }
    if (Object.keys(patch).length === 0) continue;

    let label = clean(entry.label, MAX_LABEL) || "AI suggestion";
    for (let n = 2; used.has(label.toLowerCase()); n++) {
      label = `${clean(entry.label, MAX_LABEL - 4) || "AI suggestion"} ${n}`;
    }
    used.add(label.toLowerCase());
    out.push({
      label,
      description: clean(entry.description, MAX_DESCRIPTION),
      patch,
      ...(model ? { aiModel: model } : {}),
    });
  }
  return out;
}

export type AskResult =
  | { ok: true; suggestions: IntentSuggestion[] }
  | { ok: false; message: string; kind: OllamaError["kind"] | "empty" | "unexpected" };

/** Asks the person's Ollama for suggestions. Never throws. */
export async function askForIntent(
  request: string,
  analysis: ImageAnalysis | null,
  settings: Pick<OllamaSettings, "baseUrl" | "model">,
  options: OllamaCallOptions = {},
): Promise<AskResult> {
  const text = request.trim().slice(0, MAX_REQUEST_LENGTH);
  if (!text) {
    return { ok: false, kind: "empty", message: "Describe the change you want first." };
  }
  const { system, user } = buildIntentPrompt(text, analysis);
  try {
    const answer = await chatJson({ settings, system, user, schema: intentSchema() }, options);
    return { ok: true, suggestions: validateSuggestions(answer, settings.model) };
  } catch (error) {
    if (error instanceof OllamaError)
      return { ok: false, kind: error.kind, message: error.message };
    return {
      ok: false,
      kind: "unexpected",
      message: "Something went wrong asking Ollama. Nothing was changed.",
    };
  }
}
