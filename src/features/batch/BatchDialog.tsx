import { loadPictures } from "@/features/text/loadPictures";
import { useEffect, useMemo, useRef, useState } from "react";
import { useEditor } from "@/state/editor/EditorContext";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { FORMATS, QUALITY_PRESETS } from "@/engine/image/exportOptions";
import { canEncode } from "@/engine/image/exportFormat";
import { TEMPLATE_TOKENS, findUnknownTokens, loadTemplate } from "@/engine/image/exportFilename";
import { copyLook, describeLook, isPlainLook } from "@/engine/image/editClipboard";
import type { StoredPreset } from "@/engine/storage/presets";
import type { ExportFormat, ExportQuality } from "@/types/editor";
import { BUILTIN_PRESETS } from "@/features/presets/builtinPresets";
import { ACCEPT_ATTRIBUTE } from "@/engine/image/load";
import {
  BATCH_SIZE_CHOICES,
  batchSizeSetting,
  summarizeBatch,
  type BatchSizeChoice,
} from "./batchOptions";
import { failedPositions, predictNames } from "./batchRetry";
import { MAX_BATCH_PHOTOS } from "./batchPlan";
import type { BatchSettings } from "./batchRun";
import { useBatch } from "./useBatch";

const CHOICE =
  "rounded-md border px-sm py-1.5 text-[12px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40";
const choiceClass = (on: boolean) =>
  `${CHOICE} ${on ? "border-accent text-accent" : "border-border text-text-secondary hover:text-text-primary"}`;
const LABEL = "mb-xs text-[11px] uppercase tracking-[0.12em] text-text-muted";

type LookChoice = {
  id: string;
  name: string;
  detail: string | null;
  look: BatchSettings["look"];
};

/**
 * Applies one look to many photos and hands back a zip. Opened from the Presets tool. It can't be
 * closed while a batch is running (Cancel stops it), so a batch is never left going unseen.
 */
export function BatchDialog({
  open,
  onOpenChange,
  userPresets,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  userPresets: StoredPreset[];
}) {
  const { state: editor, photos, exportablePhotos } = useEditor();
  const batch = useBatch();
  const { state, plan } = batch;
  const fileInput = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);

  const current = useMemo(() => copyLook(editor.edit), [editor.edit]);
  const looks: LookChoice[] = useMemo(
    () => [
      ...(isPlainLook(current)
        ? []
        : [
            {
              id: "current",
              name: "This photo's current look",
              detail: describeLook(current),
              look: current,
            },
          ]),
      ...BUILTIN_PRESETS.map((p) => ({ id: p.id, name: p.name, detail: null, look: p })),
      ...userPresets.map((p) => ({ id: p.id, name: p.name, detail: null, look: p })),
    ],
    [current, userPresets],
  );
  // With two or more photos in the session, they can all be written with their own edits instead.
  const [chosenMode, setChosenMode] = useState<"files" | "session">("files");
  const mode = photos.length >= 2 ? chosenMode : "files";
  const [lookId, setLookId] = useState<string | null>(null);
  const look = looks.find((l) => l.id === lookId) ?? looks[0]!;

  const [format, setFormat] = useState<ExportFormat>("image/jpeg");
  const [qualityKey, setQualityKey] = useState<ExportQuality>("high");
  const [sizeChoice, setSizeChoice] = useState<BatchSizeChoice>("original");
  const [longEdge, setLongEdge] = useState("2048");
  const [template, setTemplate] = useState(loadTemplate);
  const [encodable, setEncodable] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (!open) return;
    let alive = true;
    void Promise.all(FORMATS.map(async (f) => [f.value, await canEncode(f.value)] as const)).then(
      (pairs) => alive && setEncodable(Object.fromEntries(pairs)),
    );
    return () => {
      alive = false;
    };
  }, [open]);

  const size = batchSizeSetting(sizeChoice, longEdge);
  const unknownTokens = findUnknownTokens(template);
  const running = state.phase === "running";
  const canStart =
    (mode === "session" ? photos.length > 0 : plan.accepted.length > 0) && size !== null;
  const saved = state.items.filter((i) => i.status === "saved").length;

  const changeOpen = (next: boolean) => {
    if (!next && running) return; // Cancel stops a batch; closing doesn't
    if (!next) batch.reset();
    onOpenChange(next);
  };

  const choose = (list: FileList | null) => {
    if (list) batch.addFiles(Array.from(list));
  };

  const begin = () => {
    if (!size) return;
    const quality = QUALITY_PRESETS.find((q) => q.key === qualityKey)!.value;
    if (mode === "session") {
      const chosen = exportablePhotos();
      // Photos that haven't been opened in this visit don't have their pictures loaded yet.
      void Promise.all(chosen.map((p) => loadPictures(p.id, p.edit))).then(() =>
        batch.startSession(chosen, { format, quality, size, template }),
      );
      return;
    }
    void batch.start({
      look: look.look,
      format,
      quality: QUALITY_PRESETS.find((q) => q.key === qualityKey)!.value,
      size,
      template,
    });
  };

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogContent
        className="max-h-[90vh] overflow-y-auto"
        onEscapeKeyDown={(e) => running && e.preventDefault()}
        onInteractOutside={(e) => running && e.preventDefault()}
      >
        <DialogHeader>
          <DialogTitle>Apply a look to many photos</DialogTitle>
          <DialogDescription>
            {mode === "session"
              ? "Pictoe saves every photo in this session together as a zip, each with its own edits, crop and local areas. No photo info is carried over."
              : "Pictoe applies the look to each photo and saves them together as a zip. Only the look is applied: each photo keeps its own framing, and no local areas or photo info are carried over."}
          </DialogDescription>
        </DialogHeader>

        {state.phase === "setup" && (
          <div className="flex flex-col gap-md">
            {photos.length >= 2 && (
              <fieldset>
                <legend className={LABEL}>What to save</legend>
                <div className="flex flex-col gap-xs">
                  <label className="flex items-start gap-sm text-[13px] text-text-primary">
                    <input
                      type="radio"
                      name="batch-mode"
                      checked={mode === "files"}
                      onChange={() => setChosenMode("files")}
                      className="mt-1 accent-[var(--accent,currentColor)]"
                    />
                    <span>Photos I choose, with one look applied to all</span>
                  </label>
                  <label className="flex items-start gap-sm text-[13px] text-text-primary">
                    <input
                      type="radio"
                      name="batch-mode"
                      checked={mode === "session"}
                      onChange={() => setChosenMode("session")}
                      className="mt-1 accent-[var(--accent,currentColor)]"
                    />
                    <span>
                      Every photo in this session, each with its own edits
                      <span className="block text-[12px] text-text-muted">
                        {photos.length} photos
                      </span>
                    </span>
                  </label>
                </div>
              </fieldset>
            )}

            {mode === "session" && (
              <ul
                aria-label="Photos in this session"
                className="max-h-24 overflow-y-auto text-[12px] text-text-muted"
              >
                {photos.map((p) => (
                  <li key={p.id} className="truncate">
                    {p.name}
                    {p.edited && <span className="text-text-secondary"> (edited)</span>}
                  </li>
                ))}
              </ul>
            )}

            {mode === "files" && (
              <div>
                <p className={LABEL}>Photos</p>
                <div
                  onDragOver={(e) => {
                    e.preventDefault();
                    setDragging(true);
                  }}
                  onDragLeave={() => setDragging(false)}
                  onDrop={(e) => {
                    e.preventDefault();
                    setDragging(false);
                    choose(e.dataTransfer.files);
                  }}
                  className={`flex flex-col items-center gap-xs rounded-md border border-dashed px-md py-lg text-center ${dragging ? "border-accent" : "border-border"}`}
                >
                  <button
                    type="button"
                    onClick={() => fileInput.current?.click()}
                    className="rounded-md border border-border px-md py-1.5 text-[13px] text-text-primary transition-colors duration-150 hover:border-accent hover:text-accent"
                  >
                    Choose photos
                  </button>
                  <p className="text-[12px] text-text-muted">
                    or drop them here. JPG, PNG, WebP, AVIF, TIFF, HEIC (Safari) or RAW previews, up
                    to {MAX_BATCH_PHOTOS} at a time.
                  </p>
                  <input
                    ref={fileInput}
                    type="file"
                    multiple
                    accept={ACCEPT_ATTRIBUTE}
                    aria-label="Choose photos"
                    className="sr-only"
                    tabIndex={-1}
                    onChange={(e) => {
                      choose(e.target.files);
                      e.target.value = ""; // so choosing the same photos again still counts
                    }}
                  />
                </div>
                {plan.accepted.length > 0 && (
                  <div className="mt-xs">
                    <div className="flex items-center justify-between">
                      <p className="text-[12px] text-text-secondary">
                        {plan.accepted.length} {plan.accepted.length === 1 ? "photo" : "photos"}{" "}
                        chosen
                      </p>
                      <button
                        type="button"
                        onClick={batch.clearFiles}
                        className="text-[12px] text-text-muted transition-colors duration-150 hover:text-text-primary"
                      >
                        Clear list
                      </button>
                    </div>
                    <ul
                      aria-label="Chosen photos"
                      className="mt-xs max-h-24 overflow-y-auto text-[12px] text-text-muted"
                    >
                      {plan.accepted.map((f) => (
                        <li key={`${f.name}|${f.size}|${f.lastModified}`} className="truncate">
                          {f.name}
                        </li>
                      ))}
                    </ul>
                  </div>
                )}
                {plan.skipped.length > 0 && (
                  <ul aria-label="Left out" className="mt-xs text-[12px] text-text-muted">
                    {plan.skipped.map((s, i) => (
                      <li key={`${s.name}-${i}`}>
                        <span className="text-text-secondary">{s.name}</span> was left out.{" "}
                        {s.reason}
                      </li>
                    ))}
                  </ul>
                )}
                {plan.warning && (
                  <p className="mt-xs text-[12px] text-text-secondary">{plan.warning}</p>
                )}
              </div>
            )}

            {mode === "files" && (
              <fieldset>
                <legend className={LABEL}>Look</legend>
                <div className="flex max-h-36 flex-col gap-xs overflow-y-auto">
                  {looks.map((l) => (
                    <label
                      key={l.id}
                      className="flex items-start gap-sm text-[13px] text-text-primary"
                    >
                      <input
                        type="radio"
                        name="batch-look"
                        checked={look.id === l.id}
                        onChange={() => setLookId(l.id)}
                        className="mt-1 accent-[var(--accent,currentColor)]"
                      />
                      <span>
                        {l.name}
                        {l.detail && (
                          <span className="block text-[12px] text-text-muted">{l.detail}</span>
                        )}
                      </span>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}

            <div>
              <p className={LABEL}>Save as</p>
              <div className="flex gap-xs">
                {FORMATS.map((f) => (
                  <button
                    key={f.value}
                    type="button"
                    aria-pressed={format === f.value}
                    disabled={encodable[f.value] === false}
                    title={
                      encodable[f.value] === false
                        ? `${f.label} isn't supported by this browser`
                        : undefined
                    }
                    onClick={() => setFormat(f.value)}
                    className={`flex-1 ${choiceClass(format === f.value)}`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
              {format !== "image/png" && (
                <div className="mt-sm flex gap-xs" role="group" aria-label="Quality">
                  {QUALITY_PRESETS.map((q) => (
                    <button
                      key={q.key}
                      type="button"
                      aria-pressed={qualityKey === q.key}
                      onClick={() => setQualityKey(q.key)}
                      className={`flex-1 ${choiceClass(qualityKey === q.key)}`}
                    >
                      {q.label}
                    </button>
                  ))}
                </div>
              )}
              <div className="mt-sm flex flex-wrap gap-xs" role="group" aria-label="Size">
                {BATCH_SIZE_CHOICES.map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    aria-pressed={sizeChoice === s.key}
                    onClick={() => setSizeChoice(s.key)}
                    className={choiceClass(sizeChoice === s.key)}
                  >
                    {s.label}
                  </button>
                ))}
              </div>
              {sizeChoice === "longEdge" && (
                <div className="mt-xs flex items-center gap-xs">
                  <input
                    inputMode="numeric"
                    aria-label="Longest side in pixels"
                    aria-invalid={size === null}
                    value={longEdge}
                    onChange={(e) => setLongEdge(e.target.value)}
                    className="w-24 rounded-md border border-border bg-canvas px-sm py-1 text-[12px] text-text-primary focus:border-accent/60 focus:outline-none"
                  />
                  <span className="text-[12px] text-text-muted">
                    {size === null
                      ? "Enter a whole number of pixels."
                      : "pixels. Smaller photos are never enlarged."}
                  </span>
                </div>
              )}
            </div>

            <div>
              <label className={`${LABEL} block`} htmlFor="batch-template">
                File name
              </label>
              <input
                id="batch-template"
                value={template}
                onChange={(e) => setTemplate(e.target.value)}
                className="w-full rounded-md border border-border bg-canvas px-sm py-1 text-[12px] text-text-primary focus:border-accent/60 focus:outline-none"
              />
              <p className="mt-xs text-[12px] text-text-muted">
                {unknownTokens.length > 0 ? `Not recognised: ${unknownTokens.join(" ")}. ` : ""}
                You can use {TEMPLATE_TOKENS.map((t) => `{${t}}`).join(" ")}. The file type is added
                for you.
              </p>
            </div>

            {canStart && (
              <details className="text-[12px] text-text-muted">
                <summary className="cursor-pointer text-text-secondary">File names</summary>
                <ul aria-label="File names" className="mt-xs max-h-24 overflow-y-auto">
                  {predictNames(
                    (mode === "session" ? photos : plan.accepted).map((p) => p.name),
                    template,
                    format,
                  ).map((name) => (
                    <li key={name} className="truncate">
                      {name}
                    </li>
                  ))}
                </ul>
              </details>
            )}

            <button
              type="button"
              onClick={begin}
              disabled={!canStart}
              className="rounded-md bg-accent px-lg py-2 text-[13px] font-medium text-accent-foreground transition-colors duration-150 hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-40"
            >
              {mode === "session"
                ? `Save ${photos.length} photos`
                : plan.accepted.length === 0
                  ? "Choose photos to start"
                  : `Apply to ${plan.accepted.length} ${plan.accepted.length === 1 ? "photo" : "photos"}`}
            </button>
          </div>
        )}

        {running && (
          <div className="flex flex-col gap-sm">
            <div
              role="progressbar"
              aria-label="Batch progress"
              aria-valuemin={0}
              aria-valuemax={state.total}
              aria-valuenow={state.items.length}
              className="h-2 w-full overflow-hidden rounded-full bg-border"
            >
              <div
                className="h-full bg-accent transition-all duration-200"
                style={{ width: `${state.total ? (state.items.length / state.total) * 100 : 0}%` }}
              />
            </div>
            <p role="status" className="text-[13px] text-text-secondary">
              {state.cancelling
                ? "Stopping after this photo…"
                : state.current
                  ? `Working on ${state.current}. ${state.items.length} of ${state.total} done.`
                  : `${state.items.length} of ${state.total} done.`}
            </p>
            <button
              type="button"
              onClick={batch.cancel}
              disabled={state.cancelling}
              className="self-start rounded-md border border-border px-md py-1.5 text-[13px] text-text-primary transition-colors duration-150 hover:border-accent hover:text-accent disabled:opacity-40"
            >
              Cancel
            </button>
          </div>
        )}

        {state.phase === "done" && (
          <div className="flex flex-col gap-sm">
            <p role="status" className="text-[13px] text-text-primary">
              {summarizeBatch(state.items, state.cancelled, state.remaining)}
            </p>
            <ul aria-label="Results" className="max-h-48 overflow-y-auto text-[12px]">
              {state.items.map((item, i) => (
                <li key={`${item.sourceName}-${i}`} className="py-0.5">
                  {item.status === "saved" ? (
                    <>
                      <span className="text-text-primary">{item.fileName}</span>{" "}
                      <span className="text-text-muted">
                        {item.width} × {item.height}
                        {item.notes.length > 0 ? `. ${item.notes.join(" ")}` : ""}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-text-primary">{item.sourceName}</span>{" "}
                      <span className="text-text-muted">was skipped. {item.reason}</span>
                    </>
                  )}
                </li>
              ))}
            </ul>
            {batch.downloadError && (
              <p role="alert" className="text-[12px] text-danger">
                {batch.downloadError}
              </p>
            )}
            <div className="flex flex-wrap gap-sm">
              <button
                type="button"
                onClick={() => void batch.download()}
                disabled={saved === 0}
                className="rounded-md bg-accent px-lg py-2 text-[13px] font-medium text-accent-foreground transition-colors duration-150 hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-40"
              >
                Download zip
              </button>
              {failedPositions(state.items).length > 0 && (
                <button
                  type="button"
                  onClick={() => void batch.retryFailed()}
                  className="rounded-md border border-border px-md py-2 text-[13px] text-text-primary transition-colors duration-150 hover:border-accent hover:text-accent"
                >
                  Retry {failedPositions(state.items).length} failed
                </button>
              )}
              <button
                type="button"
                onClick={batch.reset}
                className="rounded-md border border-border px-md py-2 text-[13px] text-text-primary transition-colors duration-150 hover:border-accent hover:text-accent"
              >
                Start another batch
              </button>
            </div>
            <p className="text-[12px] text-text-muted">
              The finished photos stay in this browser tab until you close this window.
            </p>
          </div>
        )}
      </DialogContent>
    </Dialog>
  );
}
