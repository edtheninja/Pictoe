/**
 * Registers the service worker (public/sw.js), which makes the app open offline after the first
 * visit and installable. Production builds only: in development a service worker would serve
 * stale files and hide the edits being made.
 *
 * `?nosw` is an escape hatch for debugging: it removes the worker and everything it cached, and
 * the page then loads straight from the network.
 */

type Environment = { production: boolean; supported: boolean; search: string };

export type WorkerAction = "register" | "remove" | "none";

/** Pure, so the decision is tested without a browser. */
export function workerAction({ production, supported, search }: Environment): WorkerAction {
  if (!production || !supported) return "none";
  return new URLSearchParams(search).has("nosw") ? "remove" : "register";
}

async function remove(): Promise<void> {
  const registrations = await navigator.serviceWorker.getRegistrations();
  await Promise.all(registrations.map((r) => r.unregister()));
  const names = await caches.keys();
  await Promise.all(names.filter((n) => n.startsWith("pictoe-")).map((n) => caches.delete(n)));
}

function register(): void {
  navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" }).catch(() => {
    // No service worker (a private window, an unsupported setup): the app works as it always did.
  });
}

export function registerServiceWorker(): void {
  if (typeof window === "undefined") return;
  const action = workerAction({
    production: import.meta.env.PROD,
    supported: "serviceWorker" in navigator,
    search: window.location.search,
  });
  if (action === "remove") void remove().catch(() => {});
  if (action !== "register") return;
  // After the page has loaded, so installing the worker never competes with showing the app.
  if (document.readyState === "complete") register();
  else window.addEventListener("load", register, { once: true });
}
