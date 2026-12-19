import { describe, expect, it, vi } from "vitest";
import { chatJson, listModels, OllamaError, stripFence } from "./ollamaClient";

const settings = { baseUrl: "http://localhost:11434", model: "llama3.2:3b" };
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const chatArgs = { settings, system: "sys", user: "usr", schema: { type: "object" } };

async function failure(run: () => Promise<unknown>): Promise<OllamaError> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(OllamaError);
    return error as OllamaError;
  }
  throw new Error("expected a failure");
}

describe("listModels", () => {
  it("gives the model names, sorted", async () => {
    const fetchImpl = vi.fn(async () =>
      json({ models: [{ name: "qwen2.5:7b" }, { name: "llama3.2:3b" }, {}] }),
    );
    expect(await listModels(settings, { fetchImpl })).toEqual(["llama3.2:3b", "qwen2.5:7b"]);
    expect(fetchImpl).toHaveBeenCalledWith("http://localhost:11434/api/tags", expect.anything());
  });

  it("explains a server that can't be reached (stopped, or not allowing this page)", async () => {
    const fetchImpl = async () => {
      throw new TypeError("Failed to fetch");
    };
    const error = await failure(() => listModels(settings, { fetchImpl }));
    expect(error.kind).toBe("unreachable");
    expect(error.message).toContain("OLLAMA_ORIGINS");
  });

  it("explains an error status and an unreadable answer", async () => {
    expect(
      (
        await failure(() =>
          listModels(settings, { fetchImpl: async () => json({ error: "boom" }, 500) }),
        )
      ).message,
    ).toContain("(500): boom");
    expect(
      (await failure(() => listModels(settings, { fetchImpl: async () => json({ nope: 1 }) })))
        .kind,
    ).toBe("badResponse");
    expect(
      (
        await failure(() =>
          listModels(settings, { fetchImpl: async () => new Response("<html>", { status: 200 }) }),
        )
      ).kind,
    ).toBe("badResponse");
  });

  it("refuses an address it can't use, without any request", async () => {
    const fetchImpl = vi.fn();
    const error = await failure(() => listModels({ baseUrl: "ftp://x" }, { fetchImpl }));
    expect(error.kind).toBe("badAddress");
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("chatJson", () => {
  const answer = (content: unknown) => json({ message: { role: "assistant", content } });

  it("sends the model, the schema and the two messages, and never an image", async () => {
    const fetchImpl = vi.fn(async (_url: string, _init?: RequestInit) => answer('{"ok":true}'));
    const result = await chatJson(chatArgs, { fetchImpl });
    expect(result).toEqual({ ok: true });
    const [url, init] = fetchImpl.mock.calls[0]!;
    expect(url).toBe("http://localhost:11434/api/chat");
    expect(init!.method).toBe("POST");
    const body = JSON.parse(init!.body as string);
    expect(body.model).toBe("llama3.2:3b");
    expect(body.stream).toBe(false);
    expect(body.format).toEqual({ type: "object" });
    expect(body.messages).toEqual([
      { role: "system", content: "sys" },
      { role: "user", content: "usr" },
    ]);
    expect(JSON.stringify(body)).not.toContain("images");
  });

  it("reads JSON the model wrapped in a code fence", async () => {
    expect(
      await chatJson(chatArgs, { fetchImpl: async () => answer('```json\n{"a":1}\n```') }),
    ).toEqual({ a: 1 });
  });

  it("says when Ollama doesn't have the model, and how to get it", async () => {
    const error = await failure(() =>
      chatJson(chatArgs, { fetchImpl: async () => json({ error: "model 'x' not found" }, 404) }),
    );
    expect(error.kind).toBe("noModel");
    expect(error.message).toContain("ollama pull llama3.2:3b");
  });

  it("explains an empty or non-JSON answer", async () => {
    expect(
      (await failure(() => chatJson(chatArgs, { fetchImpl: async () => answer("") }))).kind,
    ).toBe("badResponse");
    expect(
      (await failure(() => chatJson(chatArgs, { fetchImpl: async () => answer(undefined) }))).kind,
    ).toBe("badResponse");
    const notJson = await failure(() =>
      chatJson(chatArgs, { fetchImpl: async () => answer("Sure! Here you go") }),
    );
    expect(notJson.kind).toBe("badResponse");
    expect(notJson.message).toContain("wasn't in the form");
  });

  it("gives up after the time limit", async () => {
    const fetchImpl = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init!.signal!.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        ),
      );
    const error = await failure(() => chatJson(chatArgs, { fetchImpl, timeoutMs: 20 }));
    expect(error.kind).toBe("timeout");
  });

  it("stops when cancelled, and says so rather than blaming Ollama", async () => {
    const controller = new AbortController();
    const fetchImpl = (_url: string, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) =>
        init!.signal!.addEventListener("abort", () =>
          reject(new DOMException("aborted", "AbortError")),
        ),
      );
    const pending = failure(() => chatJson(chatArgs, { fetchImpl, signal: controller.signal }));
    controller.abort();
    expect((await pending).kind).toBe("cancelled");
  });

  it("does not even ask when already cancelled", async () => {
    const controller = new AbortController();
    controller.abort();
    const fetchImpl = (_url: string, init?: RequestInit) =>
      init!.signal!.aborted
        ? Promise.reject(new DOMException("aborted", "AbortError"))
        : Promise.resolve(answer("{}"));
    expect(
      (await failure(() => chatJson(chatArgs, { fetchImpl, signal: controller.signal }))).kind,
    ).toBe("cancelled");
  });
});

describe("stripFence", () => {
  it("removes a code fence and leaves plain text alone", () => {
    expect(stripFence('```json\n{"a":1}\n```')).toBe('{"a":1}');
    expect(stripFence("```\n[1]\n```")).toBe("[1]");
    expect(stripFence('  {"a":1}  ')).toBe('{"a":1}');
  });
});
