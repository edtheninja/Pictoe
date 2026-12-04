import { useState } from "react";
import { History as HistoryIcon, Check } from "lucide-react";
import * as Popover from "@radix-ui/react-popover";
import { useEditor } from "@/state/editor/EditorContext";
import type { HistorySnapshot } from "@/state/editor/editorReducer";
import { historyRows } from "@/state/editor/historyLabels";

/** The present moment, in the same shape as the entries of the history. */
const snapshotOf = (s: {
  edit: HistorySnapshot["edit"];
  maskLayers: HistorySnapshot["maskLayers"];
  activeMaskLayerId: string | null;
}): HistorySnapshot => ({
  edit: s.edit,
  maskLayers: s.maskLayers,
  activeMaskLayerId: s.activeMaskLayerId,
});

export function HistoryPanel() {
  const { state, jumpToHistory } = useEditor();
  const [open, setOpen] = useState(false);

  const rows = historyRows(state.past, snapshotOf(state), state.future);

  return (
    <Popover.Root open={open} onOpenChange={setOpen}>
      <Popover.Trigger asChild>
        <button
          type="button"
          disabled={rows.length <= 1}
          className="rounded-md p-2 text-text-secondary transition-colors hover:bg-surface hover:text-text-primary disabled:opacity-30"
          aria-label="History"
        >
          <HistoryIcon className="h-4 w-4" />
        </button>
      </Popover.Trigger>
      <Popover.Portal>
        <Popover.Content
          sideOffset={8}
          align="end"
          className="z-50 max-h-[60vh] w-72 overflow-y-auto rounded-lg border border-border bg-surface-elevated p-sm shadow-strong"
        >
          <p className="mb-xs px-sm text-[12px] uppercase tracking-[0.14em] text-text-muted">
            History
          </p>
          <ul className="flex flex-col-reverse gap-0.5">
            {rows.map((row) => (
              <li key={row.index}>
                <button
                  type="button"
                  aria-current={row.current ? "step" : undefined}
                  onClick={() => jumpToHistory(row.index)}
                  className={`flex w-full items-center justify-between gap-sm rounded-md px-sm py-1.5 text-left text-[13px] transition-colors duration-150 ${
                    row.current
                      ? "bg-accent/10 text-accent"
                      : "text-text-secondary hover:bg-surface hover:text-text-primary"
                  }`}
                >
                  <span className="truncate">{row.label}</span>
                  {row.current && <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
                </button>
              </li>
            ))}
          </ul>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
