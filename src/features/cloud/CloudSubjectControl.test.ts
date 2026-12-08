import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CloudError } from "@/engine/cloud/errors";
import { CloudSubjectControl, type CloudSubjectControlProps } from "./CloudSubjectControl";
import { idleCutout } from "./cutoutState";

const noop = () => {};

function render(overrides: Partial<CloudSubjectControlProps> = {}): string {
  return renderToStaticMarkup(
    createElement(CloudSubjectControl, {
      availability: "online",
      hasPhoto: true,
      cutout: idleCutout,
      onSelect: noop,
      onCancel: noop,
      onDismiss: noop,
      onAbout: noop,
      ...overrides,
    }),
  );
}

/** The opening tag of the button whose text contains `text`. */
function buttonOpening(html: string, text: string): string {
  const match = [...html.matchAll(/<button\b([^>]*)>((?:(?!<\/button>)[\s\S])*)<\/button>/g)].find(
    (m) => m[2]!.includes(text),
  );
  if (!match) throw new Error(`no button with "${text}" in ${html}`);
  return match[1]!;
}

const isDisabled = (html: string, text: string) => /\bdisabled=""/.test(buttonOpening(html, text));

describe("CloudSubjectControl", () => {
  it("shows nothing at all when this build has no cloud gateway", () => {
    expect(render({ availability: "unconfigured" })).toBe("");
  });

  it("offers Select subject, ready to use, with a way to read about cloud tools", () => {
    const html = render();
    expect(html).toContain("Cloud tools");
    expect(isDisabled(html, "Select subject")).toBe(false);
    expect(isDisabled(html, "About cloud tools")).toBe(false);
    expect(html).not.toContain('role="status"');
    expect(html).not.toContain('role="alert"');
  });

  it("is still usable while the first reachability check hasn't answered", () => {
    expect(isDisabled(render({ availability: "checking" }), "Select subject")).toBe(false);
  });

  it("says so, and disables the action, when the service can't be reached", () => {
    const html = render({ availability: "offline" });
    expect(isDisabled(html, "Select subject")).toBe(true);
    expect(html).toContain("Cloud tools need an internet connection.");
    expect(html).toContain("Everything else works as usual.");
    expect(buttonOpening(html, "Select subject")).toContain(
      'aria-describedby="cloud-offline-note"',
    );
    expect(html).toContain('id="cloud-offline-note"');
  });

  it("disables the action when there is no photo", () => {
    expect(isDisabled(render({ hasPhoto: false }), "Select subject")).toBe(true);
  });

  it("shows progress as a status with a Cancel, and blocks a second request", () => {
    const html = render({
      cutout: { status: "working", phase: "processing", cancelling: false },
    });
    expect(html).toMatch(/role="status"[^>]*>[\s\S]*Selecting the subject…/);
    expect(isDisabled(html, "Select subject")).toBe(true);
    expect(isDisabled(html, "Cancel")).toBe(false);
  });

  it("shows Cancelling… and stops offering Cancel once it has been pressed", () => {
    const html = render({ cutout: { status: "working", phase: "uploading", cancelling: true } });
    expect(html).toContain("Cancelling…");
    expect(isDisabled(html, "Cancel")).toBe(true);
  });

  it("shows a failure as an alert in the editor's own words, with Try again and Dismiss", () => {
    const error = new CloudError("rate_limited", { status: 429, retryAfterSecs: 30 });
    const html = render({ cutout: { status: "failed", error } });
    expect(html).toMatch(/role="alert"/);
    expect(html).toContain("You&#x27;ve used a lot of cloud requests.");
    expect(html).toContain("current edits remain safe");
    expect(html).not.toMatch(/rate_limited|429/);
    expect(isDisabled(html, "Try again")).toBe(false);
    expect(isDisabled(html, "Dismiss")).toBe(false);
  });

  it("won't offer Try again while offline or with no photo", () => {
    const cutout = { status: "failed", error: new CloudError("network") } as const;
    expect(isDisabled(render({ cutout, availability: "offline" }), "Try again")).toBe(true);
    expect(isDisabled(render({ cutout, hasPhoto: false }), "Try again")).toBe(true);
  });

  it("marks decorative icons as hidden from screen readers", () => {
    expect(render()).toMatch(/<svg[^>]*aria-hidden="true"/);
  });
});
