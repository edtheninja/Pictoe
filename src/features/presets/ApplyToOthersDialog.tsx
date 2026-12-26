import { useEffect, useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  copyLook,
  DEFAULT_PASTE_GROUPS,
  isPlainLook,
  PASTE_GROUPS,
} from "@/engine/image/editClipboard";
import { useEditor } from "@/state/editor/EditorContext";

const BUTTON = "rounded-md border border-border px-md py-1.5 text-[13px] disabled:opacity-40";

function Thumb({ blob }: { blob: Blob | null }) {
  const [url, setUrl] = useState<string>();
  useEffect(() => {
    if (!blob) return;
    const next = URL.createObjectURL(blob);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [blob]);
  return url ? (
    <img src={url} alt="" className="h-10 w-10 shrink-0 rounded object-cover" />
  ) : (
    <span className="h-10 w-10 shrink-0 rounded bg-border" />
  );
}

export function ApplyToOthersDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const { state, photos, applyLookToPhotos, undoLookBatch, lookBatchSize } = useEditor();
  const others = photos.filter((p) => !p.active);
  const [excluded, setExcluded] = useState<string[]>([]);
  const [groups, setGroups] = useState(DEFAULT_PASTE_GROUPS);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const [held, setHeld] = useState(0);
  const targets = others.filter((p) => !excluded.includes(p.id));
  const edited = targets.filter((p) => p.edited).length;
  const look = copyLook(state.edit);
  const count = (n: number) => `${n} ${n === 1 ? "photo" : "photos"}`;

  useEffect(() => {
    if (!open) return;
    setExcluded([]);
    setMessage("");
    setHeld(0);
  }, [open]);

  const apply = async () => {
    setBusy(true);
    const result = await applyLookToPhotos(
      targets.map((p) => p.id),
      look,
      groups,
    );
    setMessage(
      `Changed ${result.changed} of ${count(targets.length)}.` +
        (result.unchanged ? ` ${result.unchanged} already matched.` : "") +
        (result.failed.length ? ` Couldn't save: ${result.failed.join(", ")}.` : ""),
    );
    setBusy(false);
  };

  const undo = async (overwrite: boolean) => {
    setBusy(true);
    const result = await undoLookBatch(overwrite);
    setHeld(result.changed);
    setMessage(
      `Put back ${count(result.restored)}.` +
        (result.failed.length ? ` Couldn't save: ${result.failed.join(", ")}.` : ""),
    );
    setBusy(false);
  };

  return (
    <Dialog open={open} onOpenChange={(next) => !busy && onOpenChange(next)}>
      <DialogContent className="max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Apply to other photos</DialogTitle>
          <DialogDescription>
            This photo's settings replace the ticked groups on the photos below. Crop, masks and
            repairs stay as they are.
          </DialogDescription>
        </DialogHeader>
        <div className="flex flex-wrap gap-x-3 gap-y-1" role="group" aria-label="Settings to apply">
          {PASTE_GROUPS.map((g) => (
            <label key={g.id} className="flex items-center gap-1 text-[13px]">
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
        <p className="text-[13px]">
          {targets.length} of {others.length} photos selected
        </p>
        <ul aria-label="Target photos" className="max-h-56 space-y-1 overflow-y-auto">
          {others.map((p) => (
            <li key={p.id}>
              <label className="flex items-center gap-sm text-[13px]">
                <input
                  type="checkbox"
                  checked={!excluded.includes(p.id)}
                  onChange={(e) =>
                    setExcluded(
                      e.target.checked ? excluded.filter((id) => id !== p.id) : [...excluded, p.id],
                    )
                  }
                />
                <Thumb blob={p.thumbnail} />
                <span className="truncate">{p.name}</span>
                {p.edited && <span className="text-text-muted">(edited)</span>}
              </label>
            </li>
          ))}
        </ul>
        {edited > 0 && (
          <p className="text-[12px] text-text-secondary">
            {edited} of these have their own edits. The ticked groups will be replaced.
          </p>
        )}
        {isPlainLook(look) && (
          <p className="text-[12px] text-text-secondary">
            This photo has no tone or colour changes to apply.
          </p>
        )}
        <p role="status" className="text-[13px]">
          {message}
        </p>
        {held > 0 && (
          <div className="space-y-1 text-[13px]">
            <p>
              {count(held)} edited after the batch {held === 1 ? "was" : "were"} left alone.
            </p>
            <button type="button" className={BUTTON} onClick={() => void undo(true)}>
              Overwrite those too
            </button>
          </div>
        )}
        <div className="flex gap-sm">
          <button
            type="button"
            className={BUTTON}
            disabled={busy || targets.length === 0 || groups.length === 0 || isPlainLook(look)}
            onClick={() => void apply()}
          >
            Apply to {count(targets.length)}
          </button>
          <button
            type="button"
            className={BUTTON}
            disabled={busy || lookBatchSize === 0}
            onClick={() => void undo(false)}
          >
            Undo batch
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
