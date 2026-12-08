/**
 * Whether the person has agreed to send a copy of a photo to the cloud engine.
 *
 * Nothing is ever sent without this. The choice is remembered in this browser only, and it is
 * tied to a version: when what is sent, or who receives it, changes in a way that matters,
 * `CONSENT_VERSION` goes up and everyone is asked again. If the browser won't store it (private
 * mode, storage turned off), the choice lasts until the page is closed and then lapses, which
 * errs on the side of asking.
 */
export const CONSENT_KEY = "pictoeCloudConsent";
/** Bump when the consent text changes meaning, e.g. a different AI provider. */
export const CONSENT_VERSION = 1;

export type ConsentStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export type Consent = {
  has(): boolean;
  give(): void;
  withdraw(): void;
};

export function createConsent(store: ConsentStore | null): Consent {
  // What this page has been told, used when storage can't be relied on.
  let inMemory = false;

  return {
    has() {
      try {
        if (store?.getItem(CONSENT_KEY) === String(CONSENT_VERSION)) return true;
      } catch {
        /* unreadable storage counts as no stored answer */
      }
      return inMemory;
    },
    give() {
      inMemory = true;
      try {
        store?.setItem(CONSENT_KEY, String(CONSENT_VERSION));
      } catch {
        /* kept for this page only */
      }
    },
    withdraw() {
      inMemory = false;
      try {
        store?.removeItem(CONSENT_KEY);
      } catch {
        // If it can't be removed, overwrite it, so that withdrawing always takes effect.
        try {
          store?.setItem(CONSENT_KEY, "withdrawn");
        } catch {
          /* storage can't be written at all, so it can't hold a consent either */
        }
      }
    },
  };
}

/** The browser's own storage, or none where there isn't any. */
export function browserConsent(): Consent {
  let store: ConsentStore | null = null;
  try {
    store = typeof window === "undefined" ? null : window.localStorage;
  } catch {
    store = null; // some browsers throw just for looking at it
  }
  return createConsent(store);
}
