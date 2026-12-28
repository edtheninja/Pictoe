import { useEffect, useRef, useState } from "react";
import { Trash2 } from "lucide-react";
import { useEditor } from "@/state/editor/EditorContext";
import {
  listPresets,
  savePreset,
  savePresets,
  deletePreset,
  type StoredPreset,
} from "@/engine/storage/presets";
import {
  MAX_PRESET_FILE_BYTES,
  describeImport,
  describeParseFailure,
  parsePresetFile,
  planImport,
  presetFileName,
  serializePresets,
} from "@/engine/storage/presetFile";
import { BUILTIN_PRESETS } from "./builtinPresets";
import { presetFromEdit } from "./presetLook";
import { usePresetPreview } from "./usePresetPreview";
import { PresetThumbnail } from "./PresetThumbnail";
import { useThumbnailBase } from "./useThumbnailBase";
import {
  copyLook,
  DEFAULT_PASTE_GROUPS,
  describeLook,
  isPlainLook,
  PASTE_GROUPS,
  pasteGroups,
  sameLook,
} from "@/engine/image/editClipboard";
import { ApplyToOthersDialog } from "./ApplyToOthersDialog";
import { BatchDialog } from "@/features/batch/BatchDialog";

/**
 * Preset tiles are one swipeable row on a phone or tablet, so the panel stays short and "Yours"
 * and "Save current as preset" stay in reach; in the docked side panel (lg and up) they wrap into
 * a grid.
 */
const TILE_ROW =
  "-mx-1 flex gap-sm overflow-x-auto px-1 pb-1 lg:mx-0 lg:grid lg:grid-cols-[repeat(auto-fill,minmax(76px,1fr))] lg:overflow-visible lg:px-0 lg:pb-0";
const TILE = "flex w-[76px] shrink-0 flex-col gap-1 lg:w-auto";

export function PresetsPanel() {
  const { state, isEdited, copiedLook, copyEdits, pasteEdits, photos } = useEditor();
  const [userPresets, setUserPresets] = useState<StoredPreset[]>([]);
  const [naming, setNaming] = useState(false);
  const [name, setName] = useState("");
  const [fileNote, setFileNote] = useState<string | null>(null);
  const [batchOpen, setBatchOpen] = useState(false);
  const [othersOpen, setOthersOpen] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  // A small copy of the photo, made once, that every preset's thumbnail is drawn from.
  const thumbBase = useThumbnailBase(state.source);

  useEffect(() => {
    listPresets().then(setUserPresets);
  }, []);

  const preview = usePresetPreview();

  const saveCurrent = async () => {
    const trimmed = name.trim();
    if (!trimmed) return;
    const preset: StoredPreset = presetFromEdit(crypto.randomUUID(), trimmed, state.edit);
    await savePreset(preset);
    setUserPresets((prev) => [...prev, preset]);
    setName("");
    setNaming(false);
  };

  const exportPresets = () => {
    const blob = new Blob([serializePresets(userPresets)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = presetFileName();
    a.click();
    URL.revokeObjectURL(url);
    const n = userPresets.length;
    setFileNote(`Saved ${n} ${n === 1 ? "preset" : "presets"} to ${a.download}.`);
  };

  const importFile = async (file: File) => {
    if (file.size > MAX_PRESET_FILE_BYTES) {
      setFileNote(describeParseFailure("too-big"));
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      setFileNote("Pictoe couldn't read that file.");
      return;
    }
    const parsed = parsePresetFile(text);
    if (!parsed.ok) {
      setFileNote(describeParseFailure(parsed.reason));
      return;
    }
    // Compare against what is saved right now, not what this panel last saw.
    const plan = planImport(await listPresets(), parsed.presets);
    if (!(await savePresets(plan.toAdd))) {
      setFileNote("Pictoe couldn't save these presets in this browser.");
      return;
    }
    setUserPresets(await listPresets());
    setFileNote(describeImport(plan, parsed.skipped, parsed.fromNewerVersion));
  };

  const remove = async (id: string) => {
    await deletePreset(id);
    setUserPresets((prev) => prev.filter((p) => p.id !== id));
  };

  const canCopy = !isPlainLook(copyLook(state.edit));
  // Pasting what this photo already has would change nothing, so it is not offered.
  const [groups, setGroups] = useState(DEFAULT_PASTE_GROUPS);
  const canPaste =
    copiedLook !== null &&
    !sameLook(copyLook(state.edit), pasteGroups(state.edit, copiedLook, groups));
  const replaced = PASTE_GROUPS.filter((g) => groups.includes(g.id)).map((g) => g.label);

  return (
    <div className="flex flex-col gap-md">
      {preview.pending && (
        <div
          role="status"
          className="flex items-center gap-sm rounded-md border border-accent p-sm text-[12px]"
        >
          <span className="min-w-0 flex-1 truncate">Previewing {preview.pending.name}</span>
          <button
            type="button"
            aria-label="Apply preset"
            onClick={preview.confirm}
            className="rounded-md border border-accent px-sm py-1"
          >
            Apply
          </button>
          <button
            type="button"
            aria-label="Cancel preview"
            onClick={preview.cancel}
            className="rounded-md border border-border px-sm py-1"
          >
            Cancel
          </button>
        </div>
      )}
      <div>
        <p className="mb-xs text-[11px] uppercase tracking-[0.12em] text-text-muted">Copy edits</p>
        <div className="flex gap-xs">
          <button
            type="button"
            onClick={copyEdits}
            disabled={!canCopy}
            className="flex-1 rounded-md border border-border px-sm py-1.5 text-[12px] text-text-secondary transition-colors duration-150 hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-border disabled:hover:text-text-secondary"
          >
            Copy edits
          </button>
          <button
            type="button"
            onClick={() => pasteEdits(groups)}
            disabled={!canPaste}
            className="flex-1 rounded-md border border-border px-sm py-1.5 text-[12px] text-text-secondary transition-colors duration-150 hover:border-accent hover:text-accent disabled:cursor-not-allowed disabled:opacity-40 disabled:hover:border-border disabled:hover:text-text-secondary"
          >
            Paste edits
          </button>
        </div>
        <p role="status" className="mt-xs text-[12px] text-text-muted">
          {copiedLook
            ? `Copied: ${describeLook(copiedLook)}. Crop, healing and local areas stay with each photo.`
            : "Copy this photo's look to paste it onto another."}
        </p>
        {copiedLook && (
          <fieldset className="mt-xs">
            <legend className="text-[12px] text-text-secondary">
              {replaced.length > 0
                ? `Paste will replace: ${replaced.join(", ")}.`
                : "Choose what to paste."}
            </legend>
            <div className="mt-1 flex flex-wrap gap-x-3 gap-y-1">
              {PASTE_GROUPS.map((g) => (
                <label key={g.id} className="flex items-center gap-1 text-[12px]">
                  <input
                    type="checkbox"
                    checked={groups.includes(g.id)}
                    onChange={(e) =>
                      setGroups(
                        e.target.checked ? [...groups, g.id] : groups.filter((id) => id !== g.id),
                      )
                    }
                  />
                  {g.label}
                </label>
              ))}
            </div>
          </fieldset>
        )}
      </div>

      <div>
        <p className="mb-xs text-[11px] uppercase tracking-[0.12em] text-text-muted">Built-in</p>
        <div className={TILE_ROW}>
          {BUILTIN_PRESETS.map((p) => (
            <button
              key={p.id}
              type="button"
              {...preview.handlers(p)}
              className={`group ${TILE} text-left text-[12px] text-text-secondary transition-colors duration-150 hover:text-accent`}
            >
              <span className="block aspect-[4/3] w-full overflow-hidden rounded-md border border-border transition-colors duration-150 group-hover:border-accent">
                <PresetThumbnail preset={p} base={thumbBase} edit={state.edit} />
              </span>
              {p.name}
            </button>
          ))}
        </div>
      </div>

      <div>
        <p className="mb-xs text-[11px] uppercase tracking-[0.12em] text-text-muted">Yours</p>
        {userPresets.length === 0 && (
          <p className="text-[12px] text-text-muted">No saved presets yet.</p>
        )}
        <div className={TILE_ROW}>
          {userPresets.map((p) => (
            <div key={p.id} className={`group relative ${TILE} text-[12px]`}>
              <button
                type="button"
                {...preview.handlers(p)}
                title={p.curves ? "Includes tone curves" : undefined}
                className="flex flex-col gap-1 text-left text-text-secondary transition-colors duration-150 hover:text-accent"
              >
                <span className="block aspect-[4/3] w-full overflow-hidden rounded-md border border-border transition-colors duration-150 group-hover:border-accent">
                  <PresetThumbnail preset={p} base={thumbBase} edit={state.edit} />
                </span>
                {p.name}
              </button>
              <button
                type="button"
                onClick={() => remove(p.id)}
                aria-label={`Delete preset ${p.name}`}
                className="absolute right-1 top-1 rounded-full bg-canvas/80 p-1 text-text-muted transition-colors duration-150 hover:text-danger"
              >
                <Trash2 className="h-3 w-3" />
              </button>
            </div>
          ))}
        </div>
      </div>

      <div>
        {naming ? (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void saveCurrent();
            }}
            className="flex items-center gap-xs"
          >
            <input
              autoFocus
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Preset name"
              className="min-w-0 flex-1 rounded-md border border-border bg-canvas px-sm py-1 text-[12px] text-text-primary placeholder:text-text-muted focus:border-accent/60 focus:outline-none"
            />
            <button
              type="submit"
              className="rounded-md bg-accent px-sm py-1 text-[12px] font-medium text-accent-foreground transition-colors duration-150 hover:bg-accent-strong"
            >
              Save
            </button>
            <button
              type="button"
              onClick={() => {
                setNaming(false);
                setName("");
              }}
              className="text-[12px] text-text-muted transition-colors duration-150 hover:text-text-secondary"
            >
              Cancel
            </button>
          </form>
        ) : (
          <button
            type="button"
            onClick={() => setNaming(true)}
            disabled={!isEdited}
            className="text-[12px] text-accent transition-colors duration-150 hover:text-accent-strong disabled:cursor-not-allowed disabled:text-text-muted"
          >
            Save current as preset
          </button>
        )}
      </div>

      <div>
        <p className="mb-xs text-[11px] uppercase tracking-[0.12em] text-text-muted">Batch</p>
        <button
          type="button"
          onClick={() => setBatchOpen(true)}
          className="w-full rounded-md border border-border px-sm py-1.5 text-[12px] text-text-secondary transition-colors duration-150 hover:border-accent hover:text-accent"
        >
          Apply to many photos…
        </button>
        {photos.length >= 2 && (
          <button
            type="button"
            onClick={() => setOthersOpen(true)}
            className="mt-xs w-full rounded-md border border-border px-sm py-1.5 text-[12px] text-text-secondary hover:border-accent hover:text-accent"
          >
            Apply to other photos…
          </button>
        )}
        <ApplyToOthersDialog open={othersOpen} onOpenChange={setOthersOpen} />
        <BatchDialog open={batchOpen} onOpenChange={setBatchOpen} userPresets={userPresets} />
      </div>

      <div>
        <div className="flex items-center gap-md">
          <button
            type="button"
            onClick={exportPresets}
            disabled={userPresets.length === 0}
            className="text-[12px] text-text-secondary transition-colors duration-150 hover:text-text-primary disabled:cursor-not-allowed disabled:text-text-muted"
          >
            Export presets
          </button>
          <button
            type="button"
            onClick={() => fileInput.current?.click()}
            className="text-[12px] text-text-secondary transition-colors duration-150 hover:text-text-primary"
          >
            Import presets
          </button>
          <input
            ref={fileInput}
            type="file"
            accept=".json,application/json"
            aria-label="Import presets file"
            className="sr-only"
            tabIndex={-1}
            onChange={(e) => {
              const file = e.target.files?.[0];
              e.target.value = ""; // so choosing the same file again still counts
              if (file) void importFile(file);
            }}
          />
        </div>
        {fileNote && (
          <p role="status" className="mt-xs text-[12px] text-text-muted">
            {fileNote}
          </p>
        )}
      </div>
    </div>
  );
}
