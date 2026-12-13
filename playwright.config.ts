import { defineConfig, devices } from "@playwright/test";

/**
 * End-to-end tests drive the real app in Chromium. Run them with `bun run e2e` (or `npm run e2e`);
 * the first time, install the browser with `npx playwright install chromium`.
 * PW_NO_SANDBOX=1 is only for containers that run Chromium as root.
 *
 * `npm run e2e:devices` runs the tests in e2e/devices/ instead, on WebKit (the engine behind
 * Safari), an iPhone profile (WebKit with a phone screen and touch) and a Pixel profile (Chromium
 * with a phone screen and touch). Install the browsers first: `npx playwright install webkit chromium`.
 * These are emulations, not real devices: they match the engine, screen size and input type, but
 * not a phone's memory limits, GPU or real fingers, so a real-device check is still worth doing.
 */
const devicesMode = !!process.env["PW_DEVICES"];
const deviceTests = /devices\/.*\.spec\.ts$/;

/**
 * The cloud tests need an app built with a cloud gateway address (VITE_PICTOE_API_URL), and every
 * other test needs one without it, so the cloud tests get their own dev server on another port.
 * The address points at nothing real: the tests answer every request to it themselves
 * (e2e/cloud/), so no test ever reaches a real service.
 */
const cloudTests = /cloud\/.*\.spec\.ts$/;
const CLOUD_API = "http://127.0.0.1:8787";
const CLOUD_APP = "http://127.0.0.1:8081";

/**
 * The offline/installable tests (e2e/pwa/) need the real production build, because the service
 * worker only exists there, so they build the app and serve it (about a minute) and only run on
 * request: `npm run e2e:pwa`, or PW_PWA=1 with a normal run. They are not part of the default run,
 * so the everyday `npm run e2e` stays quick.
 */
const withPwa = !!process.env["PW_PWA"];
const pwaTests = /pwa\/.*\.spec\.ts$/;
const PWA_APP = "http://127.0.0.1:8082";

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: true,
  forbidOnly: !!process.env["CI"],
  retries: process.env["CI"] ? 1 : 0,
  ...(process.env["CI"] ? { workers: 2 } : {}),
  reporter: process.env["CI"] ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: "http://127.0.0.1:8080",
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    launchOptions: { args: process.env["PW_NO_SANDBOX"] ? ["--no-sandbox"] : [] },
  },
  projects: devicesMode
    ? [
        { name: "webkit", use: { ...devices["Desktop Safari"] }, testMatch: deviceTests },
        { name: "iphone", use: { ...devices["iPhone 14"] }, testMatch: deviceTests },
        { name: "pixel", use: { ...devices["Pixel 7"] }, testMatch: deviceTests },
        {
          name: "firefox",
          use: {
            ...devices["Desktop Firefox"],
            launchOptions: { timeout: 30_000 },
          },
          testMatch: deviceTests,
        },
      ]
    : [
        { name: "chromium", testIgnore: [deviceTests, cloudTests, pwaTests] },
        { name: "cloud", testMatch: cloudTests, use: { baseURL: CLOUD_APP } },
        ...(withPwa ? [{ name: "pwa", testMatch: pwaTests, use: { baseURL: PWA_APP } }] : []),
      ],
  webServer: [
    {
      // npm runs package scripts everywhere (laptops and CI), whichever tool installed the packages.
      command: "npm run dev -- --host 127.0.0.1",
      url: "http://127.0.0.1:8080",
      reuseExistingServer: !process.env["CI"],
      timeout: 120_000,
    },
    ...(devicesMode
      ? []
      : [
          {
            // Newer Vite versions refuse a second dev server for the same project unless told otherwise
            // (--bypass-lock); older ones don't know that flag and reject it. So pass it only when
            // this Vite has it.
            command:
              "FLAG=$(npx vite dev --help 2>&1 | grep -o -e '--bypass-lock' | head -n 1); " +
              "npm run dev -- --host 127.0.0.1 --port 8081 --strictPort $FLAG",
            url: CLOUD_APP,
            env: { VITE_PICTOE_API_URL: CLOUD_API },
            reuseExistingServer: !process.env["CI"],
            timeout: 120_000,
          },
        ]),
    ...(withPwa && !devicesMode
      ? [
          {
            // The node-server target gives a program that runs anywhere; the real deployment
            // builds for Cloudflare, with the same files and the same service worker.
            command:
              "NITRO_PRESET=node-server npm run build && PORT=8082 HOST=127.0.0.1 node .output/server/index.mjs",
            url: PWA_APP,
            // Never reuse one that's already running: it could be an older build.
            reuseExistingServer: false,
            timeout: 300_000,
          },
        ]
      : []),
  ],
});
