/** Named one-step actions over ordinary sliders (PRD R08), for the whole photo or one area. */
export const QUICK_ACTIONS = [
  { id: "shadows", label: "Open shadows", key: "shadows", delta: 40 },
  { id: "highlights", label: "Soften highlights", key: "highlights", delta: -40 },
  { id: "warmth", label: "Add warmth", key: "temperature", delta: 25 },
] as const;

export type QuickAction = (typeof QUICK_ACTIONS)[number];

/** Always worked out from the current value, so changing the strength never stacks. */
export function quickValue(action: QuickAction, current: number, strength: number): number {
  return Math.min(100, Math.max(-100, Math.round(current + (action.delta * strength) / 100)));
}
