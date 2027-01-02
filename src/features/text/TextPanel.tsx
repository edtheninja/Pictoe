import { useRef, useState } from "react";
import * as Slider from "@radix-ui/react-slider";
import { ArrowDown, ArrowUp, Eye, EyeOff, ImagePlus, Plus, Trash2 } from "lucide-react";
import { useEditor } from "@/state/editor/EditorContext";
import {
  MAX_OVERLAYS,
  MAX_OVERLAY_TEXT,
  OVERLAY_BLENDS,
  type OverlayAlign,
  type OverlayBlend,
  type OverlayFont,
  type Overlay,
} from "@/types/editor";
import { getAsset } from "@/engine/image/overlayAssets";
import { PICTURE_TYPES } from "./picture";
import {
  addLayer,
  moveLayer,
  newLayerId,
  newTextLayer,
  removeLayer,
  updateLayer,
  type LayerPatch,
} from "./layers";
import { leaveField } from "./leaveField";

const BLEND_NAMES: Record<OverlayBlend, string> = {
  normal: "Normal",
  multiply: "Multiply",
  screen: "Screen",
  overlay: "Overlay",
  "soft-light": "Soft light",
};
const FONT_NAMES: Record<OverlayFont, string> = { sans: "Sans", serif: "Serif", mono: "Mono" };
const ALIGNS: OverlayAlign[] = ["left", "center", "right"];

const field =
  "w-full rounded-md border border-border bg-surface-elevated px-sm py-1.5 text-[13px] text-text-primary";
const chip = (on: boolean) =>
  `rounded-md border px-sm py-1 text-[12px] capitalize ${
    on ? "border-accent text-text-primary" : "border-border text-text-muted"
  }`;
const iconButton =
  "grid h-7 w-7 shrink-0 place-items-center rounded-md text-text-muted hover:text-text-primary disabled:opacity-30";

export function TextPanel() {
  const { state, applyEdit, setActiveOverlay, addPicture } = useEditor();
  const picker = useRef<HTMLInputElement>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const layers = state.edit.overlays;
  const active = layers.find((l) => l.id === state.activeOverlayId) ?? null;
  const set = (overlays: Overlay[]) => applyEdit({ overlays });
  const hasPicture = layers.some((l) => l.kind === "image");

  const add = () => {
    const layer = newTextLayer(newLayerId());
    set(addLayer(layers, layer));
    setActiveOverlay(layer.id);
  };

  return (
    <div className="flex flex-col gap-sm">
      <button
        type="button"
        onClick={add}
        disabled={layers.length >= MAX_OVERLAYS}
        className="flex items-center justify-center gap-sm rounded-md bg-surface-elevated px-md py-2 text-[13px] text-text-primary disabled:opacity-40"
      >
        <Plus className="h-4 w-4" /> Add text
      </button>
      <button
        type="button"
        onClick={() => picker.current?.click()}
        disabled={!hasPicture && layers.length >= MAX_OVERLAYS}
        className="flex items-center justify-center gap-sm rounded-md bg-surface-elevated px-md py-2 text-[13px] text-text-primary disabled:opacity-40"
      >
        <ImagePlus className="h-4 w-4" /> {hasPicture ? "Replace picture" : "Add picture"}
      </button>
      <input
        ref={picker}
        type="file"
        accept={PICTURE_TYPES.join(",")}
        aria-label="Picture file"
        className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = ""; // so the same file can be chosen again
          if (file) setProblem(await addPicture(file));
        }}
      />
      {problem && (
        <p role="alert" className="text-[12px] text-danger">
          {problem}
        </p>
      )}
      {layers.length >= MAX_OVERLAYS && (
        <p className="text-[12px] text-text-muted">A photo can hold {MAX_OVERLAYS} layers.</p>
      )}

      <ul aria-label="Layers" className="flex flex-col">
        {/* Topmost first, as they appear on the photo. */}
        {[...layers].reverse().map((layer) => {
          const name =
            layer.kind === "image" ? "Picture" : layer.text.trim().split("\n")[0] || "Empty text";
          const hidden = layer.visible === false;
          return (
            <li key={layer.id} className="flex items-center gap-xs">
              <button
                type="button"
                aria-pressed={layer.id === active?.id}
                onClick={() => setActiveOverlay(layer.id)}
                className={`min-w-0 flex-1 truncate text-left ${chip(layer.id === active?.id)} normal-case`}
              >
                {name}
              </button>
              <button
                type="button"
                className={iconButton}
                aria-label={`${hidden ? "Show" : "Hide"} ${name}`}
                onClick={() => set(updateLayer(layers, layer.id, { visible: hidden }))}
              >
                {hidden ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
              <button
                type="button"
                className={iconButton}
                aria-label={`Move ${name} up`}
                disabled={layer === layers[layers.length - 1]}
                onClick={() => set(moveLayer(layers, layer.id, 1))}
              >
                <ArrowUp className="h-4 w-4" />
              </button>
              <button
                type="button"
                className={iconButton}
                aria-label={`Move ${name} down`}
                disabled={layer === layers[0]}
                onClick={() => set(moveLayer(layers, layer.id, -1))}
              >
                <ArrowDown className="h-4 w-4" />
              </button>
              <button
                type="button"
                className={iconButton}
                aria-label={`Delete ${name}`}
                onClick={() => set(removeLayer(layers, layer.id))}
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          );
        })}
      </ul>

      {active && <LayerFields key={active.id} layer={active} />}
    </div>
  );
}

function LayerFields({ layer }: { layer: Overlay }) {
  const { state, applyEdit, applyEditLive, beginInteraction, endInteraction } = useEditor();
  const patch = (change: LayerPatch, live = false) =>
    (live ? applyEditLive : applyEdit)({
      overlays: updateLayer(state.edit.overlays, layer.id, change),
    });
  // One undo step for each visit to a field, not one for each letter.
  const oneStep = { onFocus: beginInteraction, onBlur: endInteraction };

  return (
    <div className="flex flex-col gap-sm border-t border-border pt-sm">
      {layer.kind === "text" && (
        <textarea
          aria-label="Text"
          rows={2}
          maxLength={MAX_OVERLAY_TEXT}
          value={layer.text}
          onChange={(e) => patch({ text: e.target.value }, true)}
          className={field}
          {...oneStep}
        />
      )}
      {layer.kind === "image" && !getAsset(layer.assetId) && (
        <p role="alert" className="text-[12px] text-danger">
          This picture could not be loaded. Replace or delete it.
        </p>
      )}
      <div className="grid grid-cols-2 gap-sm">
        {layer.kind === "text" && (
          <select
            aria-label="Font"
            value={layer.font}
            onChange={(e) => patch({ font: e.target.value as OverlayFont })}
            className={field}
          >
            {Object.entries(FONT_NAMES).map(([value, name]) => (
              <option key={value} value={value}>
                {name}
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Blend mode"
          value={layer.blend}
          onChange={(e) => patch({ blend: e.target.value as OverlayBlend })}
          className={field}
        >
          {OVERLAY_BLENDS.map((value) => (
            <option key={value} value={value}>
              {BLEND_NAMES[value]}
            </option>
          ))}
        </select>
      </div>
      {layer.kind === "text" && (
        <div className="flex flex-wrap items-center gap-xs">
          <input
            type="color"
            aria-label="Text colour"
            value={layer.color}
            onChange={(e) => patch({ color: e.target.value }, true)}
            className="h-7 w-9 rounded-md border border-border bg-transparent"
            {...oneStep}
          />
          <button
            type="button"
            aria-pressed={layer.bold}
            onClick={() => patch({ bold: !layer.bold })}
            className={chip(layer.bold)}
          >
            Bold
          </button>
          <button
            type="button"
            aria-pressed={layer.shadow}
            onClick={() => patch({ shadow: !layer.shadow })}
            className={chip(layer.shadow)}
          >
            Shadow
          </button>
          {ALIGNS.map((align) => (
            <button
              key={align}
              type="button"
              aria-label={`Align ${align}`}
              aria-pressed={layer.align === align}
              onClick={() => patch({ align })}
              className={chip(layer.align === align)}
            >
              {align}
            </button>
          ))}
        </div>
      )}
      <LayerSlider
        label="Layer size"
        caption="Size"
        min={1}
        max={layer.kind === "image" ? 150 : 50}
        value={Math.round(layer.size * 100)}
        onChange={(v) => patch({ size: v / 100 }, true)}
      />
      <LayerSlider
        label="Layer rotation"
        caption="Rotate"
        min={-180}
        max={180}
        value={layer.angle}
        onChange={(angle) => patch({ angle }, true)}
      />
      <LayerSlider
        label="Layer opacity"
        caption="Opacity"
        min={0}
        max={100}
        value={layer.opacity}
        onChange={(opacity) => patch({ opacity }, true)}
      />
    </div>
  );
}

function LayerSlider(props: {
  label: string;
  caption: string;
  min: number;
  max: number;
  value: number;
  onChange: (value: number) => void;
}) {
  const { beginInteraction, endInteraction } = useEditor();
  const [held, setHeld] = useState(false);
  // A key held down repeats keydown: only the first starts the undo step.
  const start = () => {
    if (!held) {
      leaveField();
      beginInteraction();
    }
    setHeld(true);
  };
  const stop = () => {
    endInteraction();
    setHeld(false);
  };

  return (
    <div className="grid grid-cols-[4rem_minmax(0,1fr)_2.5rem] items-center gap-sm">
      <span className="text-[13px] text-text-secondary">{props.caption}</span>
      <Slider.Root
        className="relative flex h-4 w-full touch-none select-none items-center"
        min={props.min}
        max={props.max}
        value={[props.value]}
        onPointerDown={start}
        onPointerUp={stop}
        onKeyDown={start}
        onKeyUp={stop}
        onValueChange={([v]) => props.onChange(v ?? props.value)}
      >
        <Slider.Track className="relative h-[3px] w-full grow rounded-full bg-border-strong">
          <Slider.Range className="absolute h-full rounded-full bg-accent/70" />
        </Slider.Track>
        <Slider.Thumb
          aria-label={props.label}
          className="block h-3.5 w-3.5 rounded-full border border-accent bg-surface-elevated"
        />
      </Slider.Root>
      <span className="text-right text-[12px] tabular-nums text-text-muted">{props.value}</span>
    </div>
  );
}
