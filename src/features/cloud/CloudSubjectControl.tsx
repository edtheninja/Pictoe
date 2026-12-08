import { Sparkles } from "lucide-react";
import { workingLabel, type CutoutState } from "./cutoutState";
import type { CloudAvailability } from "./CloudCutoutContext";

const linkButton =
  "rounded-sm text-[11px] text-text-muted underline-offset-2 transition-colors duration-150 hover:text-text-secondary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-40";

export type CloudSubjectControlProps = {
  availability: CloudAvailability;
  hasPhoto: boolean;
  cutout: CutoutState;
  onSelect: () => void;
  onCancel: () => void;
  onDismiss: () => void;
  onAbout: () => void;
};

/**
 * The "Select subject" action and everything the person needs to see around it. It only draws
 * what it is told: the request itself lives in CloudCutoutProvider. Nothing shows at all when the
 * build has no cloud gateway.
 */
export function CloudSubjectControl({
  availability,
  hasPhoto,
  cutout,
  onSelect,
  onCancel,
  onDismiss,
  onAbout,
}: CloudSubjectControlProps) {
  if (availability === "unconfigured") return null;

  const working = cutout.status === "working";
  const offline = availability === "offline";
  const disabled = working || offline || !hasPhoto;

  return (
    <div className="flex flex-col gap-sm">
      <p className="text-[11px] uppercase tracking-[0.12em] text-text-muted">Cloud tools</p>

      <button
        type="button"
        onClick={onSelect}
        disabled={disabled}
        aria-describedby={offline ? "cloud-offline-note" : undefined}
        className="flex items-center justify-center gap-xs rounded-md border border-border px-sm py-1.5 text-[12px] text-text-secondary transition-colors duration-150 hover:border-accent hover:text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:pointer-events-none disabled:opacity-40"
      >
        <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
        Select subject
      </button>

      {offline && (
        <p id="cloud-offline-note" className="text-[12px] leading-relaxed text-text-muted">
          Cloud tools need an internet connection. Everything else works as usual.
        </p>
      )}

      {cutout.status === "working" && (
        <div
          role="status"
          className="flex items-center justify-between gap-sm text-[12px] text-text-secondary"
        >
          <span>{workingLabel(cutout)}</span>
          <button
            type="button"
            onClick={onCancel}
            disabled={cutout.cancelling}
            className={linkButton}
          >
            Cancel
          </button>
        </div>
      )}

      {cutout.status === "failed" && (
        <div role="alert" className="flex flex-col gap-xs text-[12px]">
          <p className="leading-relaxed text-danger">{cutout.error.message}</p>
          <div className="flex gap-md">
            <button
              type="button"
              onClick={onSelect}
              disabled={offline || !hasPhoto}
              className={linkButton}
            >
              Try again
            </button>
            <button type="button" onClick={onDismiss} className={linkButton}>
              Dismiss
            </button>
          </div>
        </div>
      )}

      <button type="button" onClick={onAbout} className={`self-start ${linkButton}`}>
        About cloud tools
      </button>
    </div>
  );
}
