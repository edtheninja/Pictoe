/**
 * Talking to the person's own Ollama (https://docs.ollama.com/api): list the models it has, and
 * ask one a question whose answer must fit a JSON schema. Nothing here throws a raw error: every
 * failure becomes an OllamaError with a message a person can act on.
 */
import { normalizeBaseUrl, type OllamaSettings } from "./ollamaSettings";

export type OllamaErrorKind =
  "badAddress" | "unreachable" | "timeout" | "cancelled" | "noModel" | "http" | "badResponse";

export class OllamaError extends Error {
  constructor(
    readonly kind: OllamaErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "OllamaError";
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export type OllamaCallOptions = {
  signal?: AbortSignal;
  /** Milliseconds before giving up. The first question after Ollama starts loads the model, so it is generous. */
  timeoutMs?: number;
  fetchImpl?: FetchLike;
};

export const DEFAULT_TIMEOUT_MS = 90_000;

const UNREACHABLE =
  "Pictoe couldn't reach Ollama. Check that it is running, and that it allows this page (start it with OLLAMA_ORIGINS set to this site's address).";

function addressOf(settings: Pick<OllamaSettings, "baseUrl">): string {
  const base = normalizeBaseUrl(settings.baseUrl);
  if (!base)
    throw new OllamaError("badAddress", "That doesn't look like an address Ollama could be at.");
  return base;
}

/** Runs one request with a time limit and the caller's Cancel, turning every failure into an OllamaError. */
async function request(
  url: string,
  init: RequestInit,
  options: OllamaCallOptions,
): Promise<Response> {
  const fetchImpl: FetchLike = options.fetchImpl ?? ((i, n) => fetch(i, n));
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, options.timeoutMs ?? DEFAULT_TIMEOUT_MS);
  const onCancel = () => controller.abort();
  if (options.signal?.aborted) controller.abort();
  options.signal?.addEventListener("abort", onCancel);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } catch {
    if (timedOut)
      throw new OllamaError(
        "timeout",
        "Ollama took too long to answer. A larger model may need more time to start.",
      );
    if (options.signal?.aborted) throw new OllamaError("cancelled", "Cancelled.");
    throw new OllamaError("unreachable", UNREACHABLE);
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener("abort", onCancel);
  }
}

/** The text Ollama gives with an error, when it gives a short one. */
async function errorText(response: Response): Promise<string | null> {
  try {
    const body: unknown = await response.json();
    const text = (body as { error?: unknown } | null)?.error;
    return typeof text === "string" && text.length <= 160 ? text : null;
  } catch {
    return null;
  }
}

async function failFor(response: Response, model?: string): Promise<never> {
  const detail = await errorText(response);
  if (response.status === 404 && model) {
    throw new OllamaError(
      "noModel",
      `Ollama doesn't have a model called ${model}. Get it with: ollama pull ${model}`,
    );
  }
  throw new OllamaError(
    "http",
    `Ollama answered with an error (${response.status})${detail ? `: ${detail}` : "."}`,
  );
}

/** The names of the models Ollama has, sorted. */
export async function listModels(
  settings: Pick<OllamaSettings, "baseUrl">,
  options: OllamaCallOptions = {},
): Promise<string[]> {
  const response = await request(`${addressOf(settings)}/api/tags`, { method: "GET" }, options);
  if (!response.ok) return failFor(response);
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw new OllamaError("badResponse", "Ollama's answer wasn't something Pictoe could read.");
  }
  const models = (body as { models?: unknown } | null)?.models;
  if (!Array.isArray(models)) {
    throw new OllamaError("badResponse", "Ollama's answer wasn't something Pictoe could read.");
  }
  return models
    .map((m) => (m as { name?: unknown } | null)?.name)
    .filter((name): name is string => typeof name === "string" && name !== "")
    .sort((a, b) => a.localeCompare(b));
}

/** Models sometimes wrap JSON in a code fence even when told not to. */
export function stripFence(text: string): string {
  const match = /^```(?:json)?\s*([\s\S]*?)\s*```$/i.exec(text.trim());
  return (match ? match[1]! : text).trim();
}

export type ChatJsonArgs = {
  settings: Pick<OllamaSettings, "baseUrl" | "model">;
  system: string;
  user: string;
  /** The JSON schema the answer must fit. */
  schema: object;
};

/**
 * Asks the model one question and returns its answer as parsed JSON. The schema goes in Ollama's
 * `format` field, which makes it produce JSON of that shape. No image is ever attached.
 */
export async function chatJson(
  args: ChatJsonArgs,
  options: OllamaCallOptions = {},
): Promise<unknown> {
  const { settings } = args;
  const response = await request(
    `${addressOf(settings)}/api/chat`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model: settings.model,
        stream: false,
        format: args.schema,
        options: { temperature: 0.2 },
        messages: [
          { role: "system", content: args.system },
          { role: "user", content: args.user },
        ],
      }),
    },
    options,
  );
  if (!response.ok) return failFor(response, settings.model);
  let content: unknown;
  try {
    content = ((await response.json()) as { message?: { content?: unknown } } | null)?.message
      ?.content;
  } catch {
    throw new OllamaError("badResponse", "Ollama's answer wasn't something Pictoe could read.");
  }
  if (typeof content !== "string" || content.trim() === "") {
    throw new OllamaError(
      "badResponse",
      "The model gave no answer. Try again, or try a different model.",
    );
  }
  try {
    return JSON.parse(stripFence(content));
  } catch {
    throw new OllamaError(
      "badResponse",
      "The model's answer wasn't in the form Pictoe asked for. Try again, or try a different model.",
    );
  }
}
