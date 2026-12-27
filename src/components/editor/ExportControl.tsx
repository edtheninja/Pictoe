import { useEffect, useMemo, useRef, useState } from "react";
import { Download } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { useEditor } from "@/state/editor/EditorContext";
import { exportImageSafely, outputSize } from "@/engine/image/render";
import { getRenderClient } from "@/engine/image/renderClient";
import { describeScaledExport } from "@/engine/image/exportFallback";
import {
  DEFAULT_TEMPLATE,
  TEMPLATE_TOKENS,
  buildFilename,
  findUnknownTokens,
  loadTemplate,
  saveTemplate,
} from "@/engine/image/exportFilename";
import { canEncode, resolveExportOutcome } from "@/engine/image/exportFormat";
import {
  describeSourceColour,
  readSourceColour,
  withSrgbTag,
  type SourceColour,
} from "@/engine/image/colourProfile";
import {
  photoInfoChoice,
  photoInfoExportOptions,
  readPhotoInfo,
  withPhotoInfo,
  type PhotoInfo,
} from "@/engine/image/photoInfo";
import {
  ORIGINAL_SIZE,
  describeSizeNote,
  parseWholeNumber,
  resolveExportSize,
  type SizeSetting,
} from "@/engine/image/exportSize";
import { describeSize } from "@/engine/image/limits";
import { FORMATS, QUALITY_PRESETS } from "@/engine/image/exportOptions";
import type { ExportFormat, ExportQuality } from "@/types/editor";

type SizeChoice = "original" | "75" | "50" | "25" | "custom";

const SIZE_CHOICES: { key: SizeChoice; label: string }[] = [
  { key: "original", label: "Original" },
  { key: "75", label: "75%" },
  { key: "50", label: "50%" },
  { key: "25", label: "25%" },
  { key: "custom", label: "Custom" },
];

export function ExportControl() {
  const { state, setProcessing, setError } = useEditor();
  const [format, setFormat] = useState<ExportFormat>("image/jpeg");
  const [qualityMode, setQualityMode] = useState<ExportQuality>("high");
  const [customQuality, setCustomQuality] = useState(80); // percent, 1–100
  const [sizeChoice, setSizeChoice] = useState<SizeChoice>("original");
  // The custom size is two views of one number: the longest side in pixels, or a percent of the
  // original. They are text so that a half-typed value ("2") is allowed; the one edited last wins.
  const [customPixels, setCustomPixels] = useState("");
  const [customPercent, setCustomPercent] = useState("");
  const [customLead, setCustomLead] = useState<"pixels" | "percent">("pixels");
  const [open, setOpen] = useState(false);
  // Which formats this browser can really save (Safari can't encode WebP). Unknown until probed.
  const [encodable, setEncodable] = useState<Record<string, boolean>>({});
  const [notice, setNotice] = useState<string | null>(null);
  // How the saved file is named. Remembered between visits; the extension is never part of it.
  const [template, setTemplate] = useState(loadTemplate);
  const [showTokens, setShowTokens] = useState(false);
  const templateInput = useRef<HTMLInputElement>(null);
  // Photo info (camera, date, and optionally location) from the original file. Off unless asked:
  // exports carry no metadata by default. Neither switch is remembered between visits, and the
  // location switch is turned off again for every new photo. undefined = still reading the file.
  const [photoInfo, setPhotoInfo] = useState<PhotoInfo | null | undefined>(undefined);
  const [keepInfo, setKeepInfo] = useState(false);
  const [keepLocation, setKeepLocation] = useState(false);
  const sourceBlob = state.source?.blob;
  useEffect(() => {
    setPhotoInfo(undefined);
    setKeepLocation(false);
    if (!sourceBlob) return;
    let alive = true;
    readPhotoInfo(sourceBlob).then((info) => {
      if (alive) setPhotoInfo(info);
    });
    return () => {
      alive = false;
    };
  }, [sourceBlob]);
  const infoChoice = photoInfoChoice(format, photoInfo);
  // The colour profile the photo came in with, so a wide-gamut photo can be explained. undefined
  // while the original file is still being read.
  const [sourceColour, setSourceColour] = useState<SourceColour | undefined>(undefined);
  useEffect(() => {
    setSourceColour(undefined);
    if (!sourceBlob) return;
    let alive = true;
    readSourceColour(sourceBlob).then((colour) => {
      if (alive) setSourceColour(colour);
    });
    return () => {
      alive = false;
    };
  }, [sourceBlob]);
  const colourNote = describeSourceColour(sourceColour);
  const busy = state.processing === "exporting";
  // What a save is doing and for how long. Drawing and encoding report no percentage.
  const [finishing, setFinishing] = useState(false);
  const [seconds, setSeconds] = useState(0);
  useEffect(() => {
    if (!busy) return;
    setSeconds(0);
    const timer = setInterval(() => setSeconds((s) => s + 1), 1000);
    return () => clearInterval(timer);
  }, [busy]);

  const quality =
    qualityMode === "custom"
      ? customQuality / 100
      : QUALITY_PRESETS.find((p) => p.key === qualityMode)!.value;

  // The size of the photo as it would be saved at full size (after crop and rotation).
  const full = useMemo(
    () => (state.source ? outputSize(state.source.width, state.source.height, state.edit) : null),
    [state.source, state.edit],
  );
  const longest = full ? Math.max(full.width, full.height) : 0;

  /** The size the user has asked for, or null while a custom value is not a usable number. */
  const sizeSetting: SizeSetting | null = useMemo(() => {
    if (sizeChoice === "original") return ORIGINAL_SIZE;
    if (sizeChoice !== "custom") return { mode: "percent", percent: Number(sizeChoice) };
    if (customLead === "pixels") {
      const pixels = parseWholeNumber(customPixels);
      return pixels && pixels > 0 ? { mode: "longEdge", pixels } : null;
    }
    const percent = parseWholeNumber(customPercent);
    return percent && percent > 0 ? { mode: "percent", percent } : null;
  }, [sizeChoice, customLead, customPixels, customPercent]);
  const resolved =
    full && sizeSetting ? resolveExportSize(sizeSetting, full.width, full.height) : null;

  const changeTemplate = (text: string) => {
    setTemplate(text);
    saveTemplate(text);
    setNotice(null);
  };
  /** Adds a token where the cursor is (or at the end), then puts the cursor after it. */
  const insertToken = (token: string) => {
    const input = templateInput.current;
    const at = input?.selectionStart ?? template.length;
    const to = input?.selectionEnd ?? at;
    const text = `${template.slice(0, at)}{${token}}${template.slice(to)}`;
    changeTemplate(text);
    const caret = at + token.length + 2;
    requestAnimationFrame(() => {
      input?.focus();
      input?.setSelectionRange(caret, caret);
    });
  };
  const unknownTokens = findUnknownTokens(template);
  const selectedFormat = FORMATS.find((f) => f.value === format)!;
  // What the name will look like. Uses the size asked for; the saved name uses the size written.
  const previewName =
    state.source && (resolved ?? full)
      ? buildFilename(template, {
          originalName: state.source.name,
          width: (resolved ?? full)!.width,
          height: (resolved ?? full)!.height,
          extension: selectedFormat.ext,
        })
      : null;

  const chooseSize = (choice: SizeChoice) => {
    setSizeChoice(choice);
    setNotice(null);
    // Opening Custom starts from the size it would save at now, so the fields are never empty.
    if (choice === "custom" && customPixels === "" && customPercent === "" && longest > 0) {
      setCustomPixels(String(resolved?.longEdge ?? longest));
      setCustomPercent(String(Math.round(((resolved?.longEdge ?? longest) / longest) * 100)));
      setCustomLead("pixels");
    }
  };
  const typePixels = (text: string) => {
    setCustomPixels(text);
    setCustomLead("pixels");
    setNotice(null);
    const n = parseWholeNumber(text);
    setCustomPercent(n && longest > 0 ? String(Math.round((n / longest) * 100)) : "");
  };
  const typePercent = (text: string) => {
    setCustomPercent(text);
    setCustomLead("percent");
    setNotice(null);
    const n = parseWholeNumber(text);
    setCustomPixels(n && longest > 0 ? String(Math.round((longest * n) / 100)) : "");
  };

  useEffect(() => {
    let alive = true;
    Promise.all(FORMATS.map(async (f) => [f.value, await canEncode(f.value)] as const)).then(
      (results) => {
        if (!alive) return;
        const support: Record<string, boolean> = Object.fromEntries(results);
        setEncodable(support);
        setFormat((current) => (support[current] === false ? "image/jpeg" : current));
      },
    );
    return () => {
      alive = false;
    };
  }, []);

  // Each save has a number; cancelling moves on, so a late result is thrown away.
  const run = useRef(0);
  const cancelExport = () => {
    run.current += 1;
    setProcessing("idle");
    setNotice("Export cancelled. Your edits are unchanged.");
  };

  const handleExport = async () => {
    const mine = ++run.current;
    if (!state.source || !sizeSetting) return;
    setProcessing("exporting");
    setFinishing(false);
    try {
      const result = await exportImageSafely(
        state.source.element,
        state.source.width,
        state.source.height,
        state.edit,
        format,
        quality,
        state.maskLayers,
        sizeSetting,
        // Render and encode in the Worker, so a large export doesn't freeze the page. Null (no
        // Worker in this browser) means the same work happens here, as before.
        getRenderClient(),
      );
      const { blob: encoded } = result;
      if (mine === run.current) setFinishing(true);
      // Name the file after what the browser actually produced, not just what was asked for.
      const outcome = resolveExportOutcome(format, encoded);
      // Photo info goes into whatever the browser really produced (JPEG, PNG or WebP), sized as
      // written. If it can't be added the file is still saved, without it, and the note says so.
      let blob = encoded;
      let infoNote: string | null = null;
      const infoOptions = photoInfoExportOptions(keepInfo, keepLocation, photoInfo, {
        width: result.width,
        height: result.height,
      });
      if (infoOptions && photoInfo) {
        blob = await withPhotoInfo(encoded, photoInfo, infoOptions);
        if (blob === encoded)
          infoNote = "Pictoe couldn't add the photo info, so it saved the file without it.";
      }
      // Say sRGB in the file itself (a profile in a JPEG, the sRGB chunk in a PNG), so no program
      // has to guess. If that can't be done the file is saved as it was: untagged still means sRGB.
      blob = await withSrgbTag(blob);
      if (mine !== run.current) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      // Named from the size actually written, which is smaller than asked if the browser had to step down.
      a.download = buildFilename(template, {
        originalName: state.source.name,
        width: result.width,
        height: result.height,
        extension: outcome.extension,
      });
      a.click();
      URL.revokeObjectURL(url);
      setProcessing("idle");
      const notes = [
        outcome.message,
        infoNote,
        result.scaled ? describeScaledExport(result.requested, result) : null,
      ].filter(Boolean);
      if (notes.length > 0) {
        setNotice(notes.join(" ")); // keep the popover open so the note is seen
      } else {
        setNotice(null);
        setOpen(false);
      }
    } catch {
      if (mine !== run.current) return;
      setProcessing("error");
      setError("Pictoe couldn't save this image. Try a different format or a smaller size.");
    }
  };

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={!state.source}
          className="flex items-center gap-sm rounded-md bg-accent px-lg py-1.5 text-[13px] font-medium text-accent-foreground transition-colors duration-150 hover:bg-accent-strong disabled:opacity-40"
        >
          <Download className="h-4 w-4" />
          Export
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          aria-label="Export options"
          sideOffset={8}
          align="end"
          collisionPadding={8}
          // The panel is tall (format, quality, size, file name, colour, photo info), so on a short
          // window it must stop at the screen's edge and scroll, or "Save image" is out of reach.
          className="z-50 max-h-[var(--radix-popover-content-available-height)] w-64 overflow-y-auto overscroll-contain rounded-lg border border-border bg-surface-elevated p-lg shadow-strong"
        >
          <p className="mb-sm text-[12px] uppercase tracking-[0.14em] text-text-muted">Format</p>
          <div className="mb-lg flex gap-xs">
            {FORMATS.map((f) => (
              <button
                key={f.value}
                type="button"
                onClick={() => {
                  setFormat(f.value);
                  setNotice(null);
                }}
                disabled={encodable[f.value] === false}
                title={
                  encodable[f.value] === false
                    ? `${f.label} isn't supported by this browser`
                    : undefined
                }
                aria-pressed={format === f.value}
                className={`flex-1 rounded-md border px-sm py-1.5 text-[12px] transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-40 ${format === f.value ? "border-accent text-accent" : "border-border text-text-secondary hover:text-text-primary"}`}
              >
                {f.label}
              </button>
            ))}
          </div>

          {format !== "image/png" && (
            <>
              <p className="mb-sm text-[12px] uppercase tracking-[0.14em] text-text-muted">
                Quality
              </p>
              <div className="mb-sm flex gap-xs">
                {QUALITY_PRESETS.map((q) => (
                  <button
                    key={q.key}
                    type="button"
                    onClick={() => setQualityMode(q.key)}
                    aria-pressed={qualityMode === q.key}
                    className={`flex-1 rounded-md border px-sm py-1.5 text-[12px] transition-colors duration-150 ${qualityMode === q.key ? "border-accent text-accent" : "border-border text-text-secondary hover:text-text-primary"}`}
                  >
                    {q.label}
                  </button>
                ))}
                <button
                  type="button"
                  onClick={() => setQualityMode("custom")}
                  aria-pressed={qualityMode === "custom"}
                  className={`flex-1 rounded-md border px-sm py-1.5 text-[12px] transition-colors duration-150 ${qualityMode === "custom" ? "border-accent text-accent" : "border-border text-text-secondary hover:text-text-primary"}`}
                >
                  Custom
                </button>
              </div>

              {qualityMode === "custom" && (
                <div className="mb-lg flex items-center gap-sm">
                  <input
                    type="range"
                    min={1}
                    max={100}
                    step={1}
                    value={customQuality}
                    onChange={(e) => setCustomQuality(Number(e.target.value))}
                    aria-label="Custom export quality"
                    className="h-1.5 w-full flex-1 cursor-pointer appearance-none rounded-full bg-border-strong accent-accent"
                  />
                  <span className="w-9 shrink-0 text-right text-[12px] tabular-nums text-text-muted">
                    {customQuality}%
                  </span>
                </div>
              )}
              {qualityMode !== "custom" && <div className="mb-lg" />}
            </>
          )}

          <p className="mb-sm text-[12px] uppercase tracking-[0.14em] text-text-muted">Size</p>
          <div role="radiogroup" aria-label="Size" className="mb-sm flex flex-wrap gap-xs">
            {SIZE_CHOICES.map((c) => (
              <button
                key={c.key}
                type="button"
                role="radio"
                aria-checked={sizeChoice === c.key}
                onClick={() => chooseSize(c.key)}
                className={`flex-1 rounded-md border px-sm py-1.5 text-[12px] transition-colors duration-150 ${sizeChoice === c.key ? "border-accent text-accent" : "border-border text-text-secondary hover:text-text-primary"}`}
              >
                {c.label}
              </button>
            ))}
          </div>

          {sizeChoice === "custom" && (
            <div className="mb-sm grid grid-cols-2 gap-sm">
              <label className="flex flex-col gap-xs text-[11px] text-text-muted">
                Longest side (px)
                <input
                  type="text"
                  inputMode="numeric"
                  value={customPixels}
                  onChange={(e) => typePixels(e.target.value)}
                  aria-invalid={sizeSetting === null}
                  className="rounded-md border border-border bg-surface px-sm py-1.5 text-[13px] tabular-nums text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                />
              </label>
              <label className="flex flex-col gap-xs text-[11px] text-text-muted">
                Percent of original
                <input
                  type="text"
                  inputMode="numeric"
                  value={customPercent}
                  onChange={(e) => typePercent(e.target.value)}
                  aria-invalid={sizeSetting === null}
                  className="rounded-md border border-border bg-surface px-sm py-1.5 text-[13px] tabular-nums text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                />
              </label>
            </div>
          )}

          <p role="status" className="mb-lg text-[12px] text-text-secondary">
            {resolved
              ? `Saves at ${describeSize(resolved.width, resolved.height)}`
              : "Enter a whole number, like 2048."}
            {resolved && describeSizeNote(resolved.note) && (
              <span className="mt-xs block text-text-muted">{describeSizeNote(resolved.note)}</span>
            )}
          </p>

          <p className="mb-sm text-[12px] uppercase tracking-[0.14em] text-text-muted">File name</p>
          <input
            ref={templateInput}
            type="text"
            value={template}
            onChange={(e) => changeTemplate(e.target.value)}
            maxLength={120}
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            aria-label="File name"
            aria-describedby="export-filename-preview"
            className="mb-xs w-full rounded-md border border-border bg-surface px-sm py-1.5 text-[13px] text-text-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          />
          <p
            id="export-filename-preview"
            role="status"
            className="mb-sm break-all text-[12px] text-text-secondary"
          >
            {previewName ? `Saves as ${previewName}` : null}
          </p>
          {unknownTokens.length > 0 && (
            <p className="mb-sm text-[12px] text-text-muted">
              {unknownTokens.join(", ")} {unknownTokens.length === 1 ? "isn't" : "aren't"} a known
              option, so {unknownTokens.length === 1 ? "it" : "they"} will stay in the name as
              typed.
            </p>
          )}
          <div className="mb-lg flex items-center gap-sm">
            <button
              type="button"
              onClick={() => setShowTokens((v) => !v)}
              aria-expanded={showTokens}
              className="text-[12px] text-text-muted transition-colors duration-150 hover:text-text-primary"
            >
              {showTokens ? "Hide options" : "Options"}
            </button>
            {template !== DEFAULT_TEMPLATE && (
              <button
                type="button"
                onClick={() => changeTemplate(DEFAULT_TEMPLATE)}
                className="text-[12px] text-text-muted transition-colors duration-150 hover:text-text-primary"
              >
                Reset
              </button>
            )}
          </div>
          {showTokens && (
            <div className="-mt-sm mb-lg flex flex-wrap gap-xs" aria-label="File name options">
              {TEMPLATE_TOKENS.map((token) => (
                <button
                  key={token}
                  type="button"
                  onClick={() => insertToken(token)}
                  className="rounded-md border border-border px-sm py-1 text-[11px] text-text-secondary transition-colors duration-150 hover:text-text-primary"
                >
                  {token}
                </button>
              ))}
            </div>
          )}

          <p className="mb-sm text-[12px] uppercase tracking-[0.14em] text-text-muted">Colour</p>
          <div className="mb-lg flex flex-col gap-xs text-[12px] text-text-muted">
            <p>
              Saved as sRGB, the colour space browsers and most screens use
              {format === "image/webp" ? "." : ", and the file says so."}
            </p>
            {colourNote && <p role="note">{colourNote}</p>}
          </div>

          <p className="mb-sm text-[12px] uppercase tracking-[0.14em] text-text-muted">
            Photo info
          </p>
          {infoChoice.kind === "unavailable" ? (
            <p className="mb-lg text-[12px] text-text-muted">{infoChoice.reason}</p>
          ) : (
            <div className="mb-lg flex flex-col gap-xs">
              <label className="flex items-start gap-sm text-[13px] text-text-secondary">
                <input
                  type="checkbox"
                  checked={keepInfo}
                  onChange={(e) => {
                    setKeepInfo(e.target.checked);
                    // Turning the info off also turns location off, so it can't come back on by itself.
                    if (!e.target.checked) setKeepLocation(false);
                  }}
                  className="mt-0.5 h-4 w-4 accent-accent"
                />
                <span>
                  Keep photo info
                  <span className="block text-[12px] text-text-muted">
                    {infoChoice.summary}. Off by default: exports carry none.
                  </span>
                </span>
              </label>
              {infoChoice.hasLocation && (
                <label
                  className={`ml-6 flex items-start gap-sm text-[13px] ${
                    keepInfo ? "text-text-secondary" : "text-text-muted"
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={keepInfo && keepLocation}
                    disabled={!keepInfo}
                    onChange={(e) => setKeepLocation(e.target.checked)}
                    className="mt-0.5 h-4 w-4 accent-accent"
                  />
                  <span>
                    Include location
                    <span className="block text-[12px] text-text-muted">
                      This photo records where it was taken. Anyone with the file can see it.
                    </span>
                  </span>
                </label>
              )}
            </div>
          )}

          <button
            type="button"
            onClick={handleExport}
            disabled={busy || sizeSetting === null}
            className="w-full rounded-md bg-accent py-2 text-[13px] font-medium text-accent-foreground transition-colors duration-150 hover:bg-accent-strong disabled:opacity-50"
          >
            {busy ? "Preparing…" : "Save image"}
          </button>
          {busy && (
            <div className="mt-sm space-y-1">
              <progress aria-label="Export progress" className="h-1.5 w-full accent-accent" />
              <p role="status" className="text-[12px] text-text-secondary">
                {finishing ? "Step 2 of 2: adding file details" : "Step 1 of 2: drawing your photo"}
                {seconds > 0 && ` · ${seconds} s`}
              </p>
            </div>
          )}
          {busy && (
            <button
              type="button"
              onClick={cancelExport}
              className="mt-sm w-full rounded-md border border-border py-1.5 text-[13px] text-text-secondary hover:text-text-primary"
            >
              Cancel export
            </button>
          )}
          {notice && (
            <p role="status" className="mt-sm text-[12px] text-text-secondary">
              {notice}
            </p>
          )}
          <p className="mt-sm text-[11px] text-text-muted">Your original file is never modified.</p>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
