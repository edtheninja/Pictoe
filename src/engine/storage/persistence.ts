/**
 * Asking the browser to keep the photos (docs/filmstrip-design.md, section 4.4), and asking it how
 * much room is left. A browser may clear a site's storage when the disk is short, unless the site is
 * "persistent". It may say no, and that is not an error; nothing here ever throws.
 */

type PersistApi = { persist?: () => Promise<boolean>; persisted?: () => Promise<boolean> };
type EstimateApi = { estimate?: () => Promise<{ usage?: number; quota?: number }> };

/** Asks for persistent storage unless it is already granted. Resolves true if the site is persistent. */
export async function requestPersistence(storage: PersistApi | undefined): Promise<boolean> {
  try {
    if (!storage?.persist) return false;
    if (storage.persisted && (await storage.persisted())) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}

/** How much the site uses and may use, in bytes; empty when the browser doesn't say. */
export async function readEstimate(
  storage: EstimateApi | undefined,
): Promise<{ usage?: number; quota?: number }> {
  try {
    return (await storage?.estimate?.()) ?? {};
  } catch {
    return {};
  }
}
