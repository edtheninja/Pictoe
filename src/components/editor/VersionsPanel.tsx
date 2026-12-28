import { useEffect, useState, useSyncExternalStore } from "react";
import * as Popover from "@radix-ui/react-popover";
import { Bookmark } from "lucide-react";
import { loadVersions, newPhotoId, saveVersions } from "@/engine/storage/library";
import { versionPreview } from "@/engine/storage/versionPreview";
import { framingDiffers, MAX_VERSIONS, type Version } from "@/engine/storage/versions";
import { SideBySide } from "./SideBySide";
import { useEditor } from "@/state/editor/EditorContext";

export function VersionsPanel() {
  const { state, photos, restoreVersion } = useEditor();
  const photoId = photos.find((p) => p.active)?.id;
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [list, setList] = useState<Version[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [beside, setBeside] = useState<Version | null>(null);
  const shown = useSyncExternalStore(versionPreview.subscribe, versionPreview.get, () => null);

  // Comparing ends when the panel closes or another photo is opened.
  useEffect(() => {
    let stale = false;
    setList([]);
    setProblem(null);
    if (open && photoId) {
      void loadVersions(photoId).then((found) => !stale && setList(found));
    }
    return () => {
      stale = true;
      versionPreview.set(null);
    };
  }, [open, photoId]);

  const store = async (next: Version[]) => {
    if (!photoId) return false;
    const ok = await saveVersions(photoId, next);
    if (ok) setList(next);
    setProblem(ok ? null : "Couldn't save. Browser storage may be full or blocked.");
    return ok;
  };

  const save = async () => {
    const version = {
      id: newPhotoId(),
      name: name.trim() || `Version ${list.length + 1}`,
      edit: state.edit,
      maskLayers: state.maskLayers,
    };
    if (await store([...list, version])) setName("");
  };

  const rename = async () => {
    if (!renaming) return;
    const next = renaming.name.trim();
    if (next) await store(list.map((v) => (v.id === renaming.id ? { ...v, name: next } : v)));
    setRenaming(null);
  };

  const action = "rounded-md border border-border px-2 py-1 text-[12px]";

  return (
    <>
      {beside && <SideBySide version={beside} onClose={() => setBeside(null)} />}
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <button
            type="button"
            disabled={!photoId}
            aria-label="Versions"
            className="rounded-md p-2 text-text-secondary transition-colors hover:bg-surface hover:text-text-primary disabled:opacity-30"
          >
            <Bookmark className="h-4 w-4" />
          </button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content
            sideOffset={8}
            align="end"
            className="z-50 w-72 space-y-2 rounded-lg border border-border bg-surface-elevated p-3 text-text-primary shadow-subtle"
          >
            <div className="flex gap-2">
              <input
                aria-label="Version name"
                value={name}
                maxLength={40}
                placeholder={`Version ${list.length + 1}`}
                onChange={(e) => setName(e.target.value)}
                className="min-w-0 flex-1 rounded-md border border-border bg-transparent px-2 text-[13px]"
              />
              <button
                type="button"
                className={action}
                disabled={list.length >= MAX_VERSIONS}
                onClick={() => void save()}
              >
                Save version
              </button>
            </div>
            {problem && <p className="text-[12px]">{problem}</p>}
            <ul className="max-h-64 space-y-2 overflow-y-auto">
              {list.map((v) => (
                <li key={v.id} className="space-y-1">
                  {renaming?.id === v.id ? (
                    <input
                      autoFocus
                      aria-label={`New name for ${v.name}`}
                      value={renaming.name}
                      maxLength={40}
                      onChange={(e) => setRenaming({ id: v.id, name: e.target.value })}
                      onBlur={() => void rename()}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") void rename();
                        // Escape gives up on the new name, without closing the panel.
                        if (e.key === "Escape") {
                          e.stopPropagation();
                          setRenaming(null);
                        }
                      }}
                      className="w-full rounded-md border border-border bg-transparent px-2 text-[13px]"
                    />
                  ) : (
                    <p className="truncate text-[13px] font-medium">{v.name}</p>
                  )}
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      aria-pressed={shown?.id === v.id}
                      className={`${action} aria-pressed:border-accent aria-pressed:text-accent`}
                      onClick={() => versionPreview.set(shown?.id === v.id ? null : v)}
                    >
                      Compare
                    </button>
                    {framingDiffers(v.edit, state.edit) && (
                      <button
                        type="button"
                        className={action}
                        onClick={() => {
                          setOpen(false);
                          setBeside(v);
                        }}
                      >
                        Side by side
                      </button>
                    )}
                    <button
                      type="button"
                      className={action}
                      onClick={() => {
                        restoreVersion(v.edit, v.maskLayers);
                        setOpen(false);
                      }}
                    >
                      Restore
                    </button>
                    <button
                      type="button"
                      aria-label={`Rename ${v.name}`}
                      className={action}
                      onClick={() => setRenaming({ id: v.id, name: v.name })}
                    >
                      Rename
                    </button>
                    <button
                      type="button"
                      aria-label={`Delete ${v.name}`}
                      className={action}
                      onClick={() => {
                        versionPreview.set(null);
                        void store(list.filter((other) => other.id !== v.id));
                      }}
                    >
                      Delete
                    </button>
                  </div>
                  {shown?.id === v.id && (
                    <p className="text-[12px] text-text-secondary">
                      Showing this version.
                      {framingDiffers(v.edit, state.edit) &&
                        " It is cropped or turned differently, so the picture shifts."}
                    </p>
                  )}
                </li>
              ))}
            </ul>
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
    </>
  );
}
