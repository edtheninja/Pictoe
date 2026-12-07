/**
 * Where the cloud gateway lives. Unset means the cloud tier is switched off and the editor
 * behaves exactly as it always has, with no network calls of any kind.
 */

/** http is only allowed for a machine on this computer; anything else must be https, so a photo
 *  is never sent in the clear to another host. */
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

/**
 * A usable base URL from a raw setting, or null. Accepts http(s) only, no credentials in the URL,
 * https unless the host is local. Drops any query, fragment and trailing slash.
 */
export function normalizeBaseUrl(raw: string | undefined | null): string | null {
  if (!raw) return null;
  let url: URL;
  try {
    url = new URL(raw.trim());
  } catch {
    return null;
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") return null;
  if (url.username || url.password) return null;
  if (url.protocol === "http:" && !LOCAL_HOSTS.has(url.hostname)) return null;
  return `${url.origin}${url.pathname.replace(/\/+$/, "")}`;
}

/** The configured gateway, from the build's `VITE_PICTOE_API_URL`, or null when there is none. */
export function cloudBaseUrl(): string | null {
  return normalizeBaseUrl(import.meta.env["VITE_PICTOE_API_URL"] as string | undefined);
}
