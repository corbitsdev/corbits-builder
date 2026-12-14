import { useEffect, useRef, useState, type ReactNode } from "react";
import { Button, Select } from "@corbits/react-ui";
import { ChoiceSegments } from "@corbits-builder/plugin-ui/choice-segments";
import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import { quickDesigns } from "../design-application/quick-designs.ts";
import { text } from "./definition.ts";
import {
  DENSITY_KEYS,
  FONT_KEYS,
  RADIUS_MAX_REM,
  RADIUS_STEP_REM,
  type Tweaks,
} from "./schema.ts";
import styles from "./panel.module.css";

const PRIMARY_SWATCHES = [
  "#e98428",
  "#2563eb",
  "#16a34a",
  "#7c3aed",
  "#db2777",
  "#0f172a",
];
const BACKGROUND_SWATCHES = [
  "#ffffff",
  "#faf7f2",
  "#f5f7fa",
  "#f4f4f0",
  "#f7f2fa",
];
const OWN = "own";
const DEFAULT_PRIMARY = "#2563eb";
const DEFAULT_RADIUS_REM = 0.5;

function Row({ children }: { children: ReactNode }) {
  return (
    <label className={styles.row} data-slot="tweak-row">
      {children}
    </label>
  );
}

function Swatches({
  label,
  colors,
  value,
  onPick,
}: {
  label: string;
  colors: readonly string[];
  value: string | undefined;
  onPick: (color: string) => void;
}) {
  return (
    <div className={styles.swatches} role="group" aria-label={label}>
      {colors.map((color) => (
        <button
          key={color}
          type="button"
          className={styles.swatch}
          style={{ background: color }}
          aria-label={color}
          aria-pressed={value?.toLowerCase() === color}
          onClick={() => onPick(color)}
        />
      ))}
    </div>
  );
}

// A select's value of OWN leaves the design's own choice, so the field drops out of the change.
function without<Key extends keyof Tweaks>(
  tweaks: Tweaks,
  key: Key,
  value: Tweaks[Key] | undefined,
): Tweaks {
  const next = { ...tweaks };
  delete next[key];
  return value === undefined ? next : { ...next, [key]: value };
}

function LookAndColorFields({
  tweaks,
  onChange,
}: {
  tweaks: Tweaks;
  onChange: (next: Tweaks) => void;
}) {
  return (
    <>
      <Row>
        <span>{text.look}</span>
        <Select
          value={tweaks.look ?? OWN}
          onChange={(event) => {
            const id = event.target.value;
            onChange(without(tweaks, "look", id === OWN ? undefined : id));
          }}
        >
          <option value={OWN}>{text.ownLook}</option>
          {quickDesigns.map((each) => (
            <option key={each.id} value={each.id}>
              {each.name}
            </option>
          ))}
        </Select>
      </Row>
      <Row>
        <span>{text.primary}</span>
        <input
          type="color"
          className={styles.color}
          value={tweaks.primary ?? DEFAULT_PRIMARY}
          onChange={(event) =>
            onChange({ ...tweaks, primary: event.target.value })
          }
        />
      </Row>
      <Swatches
        label={text.primary}
        colors={PRIMARY_SWATCHES}
        value={tweaks.primary}
        onPick={(color) => onChange({ ...tweaks, primary: color })}
      />
      <span className={styles.row}>{text.background}</span>
      <Swatches
        label={text.background}
        colors={BACKGROUND_SWATCHES}
        value={tweaks.background}
        onPick={(color) => onChange({ ...tweaks, background: color })}
      />
    </>
  );
}

function ShapeAndTypeFields({
  tweaks,
  onChange,
}: {
  tweaks: Tweaks;
  onChange: (next: Tweaks) => void;
}) {
  return (
    <>
      <Row>
        <span>{text.radius}</span>
        <output>{`${String(tweaks.radius ?? DEFAULT_RADIUS_REM)}rem`}</output>
      </Row>
      <input
        type="range"
        className={styles.range}
        aria-label={text.radius}
        min={0}
        max={RADIUS_MAX_REM}
        step={RADIUS_STEP_REM}
        value={tweaks.radius ?? DEFAULT_RADIUS_REM}
        onChange={(event) =>
          onChange({ ...tweaks, radius: Number(event.target.value) })
        }
      />
      <Row>
        <span>{text.font}</span>
        <Select
          value={tweaks.font ?? OWN}
          onChange={(event) => {
            const key = event.target.value;
            onChange(
              without(tweaks, "font", FONT_KEYS.find((each) => each === key)),
            );
          }}
        >
          <option value={OWN}>{text.fonts["current"]}</option>
          {FONT_KEYS.map((key) => (
            <option key={key} value={key}>
              {text.fonts[key] ?? key}
            </option>
          ))}
        </Select>
      </Row>
      <span className={styles.row}>{text.density}</span>
      <ChoiceSegments
        label={text.density}
        options={DENSITY_KEYS.map((id) => ({
          id,
          label: text.densities[id] ?? id,
        }))}
        choice={tweaks.density ?? null}
        onChoose={(id) =>
          onChange(
            without(tweaks, "density", DENSITY_KEYS.find((each) => each === id)),
          )
        }
      />
    </>
  );
}

/**
 * The person's own changes to a design's colors, corners, fonts and spacing. Apply saves them as
 * the design's next version through the designer's tweak action, and the frame beside it reloads
 * that version. The panel cannot read the design's own values, so it shows only the person's.
 */
export function TweakPanel({
  design,
  act,
  busy,
  onClose,
}: {
  /** The id of the saved design or design option. */
  design: string;
  act: NonNullable<ScreenViewProps<unknown, unknown, unknown>["act"]>;
  busy: boolean;
  onClose: () => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [tweaks, setTweaks] = useState<Tweaks>({});
  const [applied, setApplied] = useState("{}");
  useEffect(() => {
    panel.current?.querySelector("select")?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") onClose();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onClose]);
  const changed =
    Object.keys(tweaks).length > 0 && JSON.stringify(tweaks) !== applied;
  const apply = async () => {
    if ((await act("tweak", { design, ...tweaks })) === false) return;
    setApplied(JSON.stringify(tweaks));
  };
  const reset = async () => {
    if ((await act("tweak", { design, reset: true })) === false) return;
    setTweaks({});
    setApplied("{}");
  };
  return (
    <div
      ref={panel}
      className={styles.panel}
      data-slot="tweak-panel"
      role="dialog"
      aria-label={text.panel}
    >
      <LookAndColorFields tweaks={tweaks} onChange={setTweaks} />
      <ShapeAndTypeFields tweaks={tweaks} onChange={setTweaks} />
      <div className={styles.actions} data-slot="tweak-actions">
        <Button type="button" variant="ghost" size="sm" onClick={onClose}>
          {text.close}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={busy}
          onClick={() => void reset()}
        >
          {text.reset}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={!changed || busy}
          onClick={() => void apply()}
        >
          {text.apply}
        </Button>
      </div>
    </div>
  );
}
