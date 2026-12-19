import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page, type Route } from "@playwright/test";
import { openTestPhoto } from "./helpers";

/**
 * "Ask AI" with the person's own Ollama, against a stand-in Ollama (the page is routed, so no real
 * model is needed). What matters here is what is sent (words and tone numbers, never the photo),
 * that nothing changes until the person approves, and that every failure is explained.
 */

const OLLAMA = "http://localhost:11434";
const MODELS = ["qwen2.5:7b", "llama3.2:3b"];

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const reply = (route: Route, body: unknown, status = 200) =>
  route.fulfill({
    status,
    headers: CORS,
    contentType: "application/json",
    body: JSON.stringify(body),
  });

type Sent = { model: string; format: unknown; messages: { role: string; content: string }[] };
type FakeOptions = {
  answer?: unknown; // what the model "says" (it is sent as the message content)
  rawContent?: string; // or the exact text, to test a model that doesn't follow the format
  chatStatus?: number;
  chatError?: unknown;
  models?: string[];
  unreachable?: boolean;
  hold?: Promise<void>; // the chat reply waits for this, to test Cancel
};

async function fakeOllama(page: Page, options: FakeOptions = {}) {
  const sent: Sent[] = [];
  await page.route(`${OLLAMA}/**`, async (route) => {
    const request = route.request();
    if (options.unreachable) return route.abort("connectionrefused");
    if (request.method() === "OPTIONS") return route.fulfill({ status: 204, headers: CORS });
    if (request.url().endsWith("/api/tags")) {
      return reply(route, { models: (options.models ?? MODELS).map((name) => ({ name })) });
    }
    if (request.url().endsWith("/api/chat")) {
      sent.push(request.postDataJSON() as Sent);
      await options.hold;
      if (options.chatStatus)
        return reply(route, options.chatError ?? { error: "failed" }, options.chatStatus);
      const content = options.rawContent ?? JSON.stringify(options.answer ?? { suggestions: [] });
      return reply(route, { message: { role: "assistant", content } });
    }
    return route.fulfill({ status: 404, headers: CORS });
  });
  return sent;
}

const RAINY = {
  suggestions: [
    {
      label: "Rainy evening",
      description: "Cooler and a little darker.",
      adjustments: { exposure: -20, temperature: -15, contrast: 900, hueRed: 60, notASlider: 5 },
    },
  ],
};

async function openIntent(page: Page) {
  await openTestPhoto(page);
  await page.getByRole("button", { name: "Intent", exact: true }).click();
  await expect(page.getByLabel("Describe the change you want")).toBeVisible();
}

/** Turns Local AI on and waits for the connection. */
async function turnOn(page: Page) {
  await page.getByRole("button", { name: /^Local AI \(Ollama\)/ }).click();
  await page.getByLabel(/Ask a local AI/).check();
  await expect(page.getByLabel("Model")).toBeVisible();
}

const askAi = (page: Page) => page.getByRole("button", { name: "Ask AI", exact: true });
const undo = (page: Page) => page.getByRole("button", { name: "Undo" });
const slider = (page: Page, name: string) => page.getByRole("slider", { name });

test.use({ viewport: { width: 1280, height: 800 } });

test("is off until it is turned on: no Ask AI button, and Ollama is never contacted", async ({
  page,
}) => {
  const sent = await fakeOllama(page);
  let contacted = false;
  page.on("request", (request) => {
    if (request.url().startsWith(OLLAMA)) contacted = true;
  });
  await openIntent(page);
  await expect(askAi(page)).toHaveCount(0);
  await page.getByLabel("Describe the change you want").fill("warmer");
  await page.getByRole("button", { name: "Suggest" }).click();
  await page.waitForTimeout(400);
  expect(contacted).toBe(false);
  expect(sent).toHaveLength(0);
});

test("turning it on checks the connection, offers the models, and is remembered", async ({
  page,
}) => {
  await fakeOllama(page);
  await openIntent(page);
  await turnOn(page);
  await expect(page.getByLabel("Model").locator("option")).toHaveText(
    ["llama3.2:3b", "qwen2.5:7b"].sort(),
  );
  await expect(page.getByLabel("Model")).toHaveValue(
    "llama3.2:3b".localeCompare("qwen2.5:7b") < 0 ? "llama3.2:3b" : "qwen2.5:7b",
  );
  await page.getByLabel("Model").selectOption("qwen2.5:7b");
  await expect(askAi(page)).toBeVisible();

  await page.reload({ waitUntil: "networkidle" });
  await openIntent(page);
  await expect(askAi(page)).toBeVisible(); // still on, same model
  await page.getByRole("button", { name: /^Local AI \(Ollama\)/ }).click();
  await expect(page.getByLabel("Ollama address")).toHaveValue(OLLAMA);
});

test("Ask AI sends only words and tone numbers, lists a checked suggestion, and changes nothing until Apply", async ({
  page,
}) => {
  const sent = await fakeOllama(page, { answer: RAINY });
  await openIntent(page);
  await turnOn(page);
  await page.getByLabel("Model").selectOption("llama3.2:3b");

  await page.getByLabel("Describe the change you want").fill("a rainy evening feel");
  await askAi(page).click();

  const item = page.getByRole("listitem").filter({ hasText: "Rainy evening" });
  await expect(item).toBeVisible();
  await expect(item).toContainText("Suggested by llama3.2:3b");
  await expect(undo(page)).toBeDisabled(); // nothing has been applied

  // What was sent: the model, the schema, the words and tone numbers. Never the photo.
  expect(sent).toHaveLength(1);
  const body = sent[0]!;
  expect(body.model).toBe("llama3.2:3b");
  expect(JSON.stringify(body.format)).toContain("suggestions");
  expect(body.messages[1]!.content).toContain('Request: "a rainy evening feel"');
  expect(body.messages[1]!.content).toContain("average brightness");
  const wire = JSON.stringify(body);
  expect(wire).not.toMatch(/"images"|base64|data:image|blob:/);

  // Apply, then look at the sliders: valid ones moved, the out-of-range one was clamped, the made-up
  // one and the one outside the allowed set did nothing.
  await item.getByRole("button", { name: "Apply" }).click();
  await page.getByRole("button", { name: "Adjust", exact: true }).click();
  await expect(slider(page, "Exposure")).toHaveAttribute("aria-valuenow", "-20");
  await expect(slider(page, "Contrast")).toHaveAttribute("aria-valuenow", "100");
  await page.getByRole("button", { name: "Color", exact: true }).click(); // temperature is a colour slider
  await expect(slider(page, "Temperature")).toHaveAttribute("aria-valuenow", "-15");
  await expect(undo(page)).toBeEnabled();
});

test("Dismiss removes a suggestion without changing the photo", async ({ page }) => {
  await fakeOllama(page, { answer: RAINY });
  await openIntent(page);
  await turnOn(page);
  await page.getByLabel("Describe the change you want").fill("rainy");
  await askAi(page).click();
  const item = page.getByRole("listitem").filter({ hasText: "Rainy evening" });
  await item.getByRole("button", { name: "Dismiss" }).click();
  await expect(item).toHaveCount(0);
  await expect(undo(page)).toBeDisabled();
});

test.describe("when it goes wrong, it says so and changes nothing", () => {
  async function askWith(page: Page, options: FakeOptions) {
    await fakeOllama(page, options);
    await openIntent(page);
    await turnOn(page).catch(() => {}); // a stopped Ollama never shows the model list
    await page.getByLabel("Describe the change you want").fill("moodier");
  }

  test("Ollama isn't running, or doesn't allow this page", async ({ page }) => {
    await fakeOllama(page, { unreachable: true });
    await openIntent(page);
    await page.getByRole("button", { name: /^Local AI \(Ollama\)/ }).click();
    await page.getByLabel(/Ask a local AI/).check();
    await expect(page.getByRole("alert").filter({ hasText: "OLLAMA_ORIGINS" })).toBeVisible();
    await expect(askAi(page)).toHaveCount(0); // no model chosen, so nothing to ask
  });

  test("the model isn't there", async ({ page }) => {
    await askWith(page, { chatStatus: 404, chatError: { error: "model not found" } });
    await askAi(page).click();
    await expect(page.getByText(/ollama pull/)).toBeVisible();
    await expect(undo(page)).toBeDisabled();
  });

  test("the model answers in the wrong form", async ({ page }) => {
    await askWith(page, { rawContent: "Sure! Make it darker." });
    await askAi(page).click();
    await expect(page.getByText(/wasn't in the form Pictoe asked for/)).toBeVisible();
    await expect(undo(page)).toBeDisabled();
  });

  test("the model suggests nothing, or only things Pictoe can't do", async ({ page }) => {
    await askWith(page, {
      answer: {
        suggestions: [{ label: "x", description: "y", adjustments: { hueRed: 40, zoom: 9 } }],
      },
    });
    await askAi(page).click();
    await expect(page.getByText("The model didn't suggest any changes for that.")).toBeVisible();
    await expect(page.getByRole("listitem")).toHaveCount(0);
  });

  test("Ask AI with nothing typed asks for a request first, without calling Ollama", async ({
    page,
  }) => {
    const sent = await fakeOllama(page, { answer: RAINY });
    await openIntent(page);
    await turnOn(page);
    await askAi(page).click();
    await expect(page.getByText("Describe the change you want first.")).toBeVisible();
    expect(sent).toHaveLength(0);
  });

  test("Cancel stops asking, and nothing arrives late", async ({ page }) => {
    let release!: () => void;
    const hold = new Promise<void>((resolve) => (release = resolve));
    await askWith(page, { answer: RAINY, hold });
    await askAi(page).click();
    await expect(page.getByText(/^Asking /)).toBeVisible();
    await page.getByRole("button", { name: "Cancel", exact: true }).click();
    await expect(page.getByText(/^Asking /)).toHaveCount(0);
    release(); // the stand-in answers after all
    await page.waitForTimeout(500);
    await expect(page.getByRole("listitem")).toHaveCount(0);
    await expect(askAi(page)).toBeEnabled();
  });
});

test("the settings and a suggestion have no accessibility violations", async ({ page }) => {
  await fakeOllama(page, { answer: RAINY });
  await openIntent(page);
  await turnOn(page);
  await page.getByLabel("Describe the change you want").fill("rainy");
  await askAi(page).click();
  await expect(page.getByRole("listitem").filter({ hasText: "Rainy evening" })).toBeVisible();
  const tags = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"];
  const found = (await new AxeBuilder({ page }).withTags(tags).analyze()).violations;
  expect(found.map((v) => ({ id: v.id, nodes: v.nodes.map((n) => n.html.slice(0, 120)) }))).toEqual(
    [],
  );
});
