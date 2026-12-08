import { describe, expect, it } from "vitest";
import { CONSENT_KEY, CONSENT_VERSION, createConsent, type ConsentStore } from "./consent";

function memoryStore(initial: Record<string, string> = {}) {
  const data = new Map(Object.entries(initial));
  const store: ConsentStore = {
    getItem: (k) => data.get(k) ?? null,
    setItem: (k, v) => void data.set(k, v),
    removeItem: (k) => void data.delete(k),
  };
  return { store, data };
}

const broken: ConsentStore = {
  getItem: () => {
    throw new Error("storage is off");
  },
  setItem: () => {
    throw new Error("storage is off");
  },
  removeItem: () => {
    throw new Error("storage is off");
  },
};

describe("consent", () => {
  it("is not given until the person gives it", () => {
    expect(createConsent(memoryStore().store).has()).toBe(false);
  });

  it("is remembered in the browser's storage, under this version", () => {
    const { store, data } = memoryStore();
    createConsent(store).give();
    expect(data.get(CONSENT_KEY)).toBe(String(CONSENT_VERSION));
    expect(createConsent(store).has()).toBe(true); // a new page load sees it
  });

  it("can be withdrawn, and is then gone for later page loads too", () => {
    const { store, data } = memoryStore();
    const consent = createConsent(store);
    consent.give();
    consent.withdraw();
    expect(consent.has()).toBe(false);
    expect(data.has(CONSENT_KEY)).toBe(false);
    expect(createConsent(store).has()).toBe(false);
  });

  it("asks again when the version changed, or the stored value is anything else", () => {
    for (const stale of [
      String(CONSENT_VERSION - 1),
      String(CONSENT_VERSION + 1),
      "true",
      "1 ",
      "",
    ]) {
      const { store } = memoryStore({ [CONSENT_KEY]: stale });
      if (stale === String(CONSENT_VERSION)) continue;
      expect(createConsent(store).has(), JSON.stringify(stale)).toBe(false);
    }
  });

  it("lasts only for this page where storage can't be used, and never throws", () => {
    const consent = createConsent(broken);
    expect(consent.has()).toBe(false);
    expect(() => consent.give()).not.toThrow();
    expect(consent.has()).toBe(true);
    expect(() => consent.withdraw()).not.toThrow();
    expect(consent.has()).toBe(false);
    expect(createConsent(broken).has()).toBe(false); // a new page load asks again
  });

  it("works with no storage at all", () => {
    const consent = createConsent(null);
    expect(consent.has()).toBe(false);
    consent.give();
    expect(consent.has()).toBe(true);
    consent.withdraw();
    expect(consent.has()).toBe(false);
  });

  it("is withdrawn for good even when the browser refuses to remove the stored copy", () => {
    const { store } = memoryStore();
    const stubborn: ConsentStore = { ...store, removeItem: broken.removeItem };
    const consent = createConsent(stubborn);
    consent.give();
    consent.withdraw();
    expect(consent.has()).toBe(false);
    expect(createConsent(stubborn).has()).toBe(false); // and a later page load agrees
  });
});
