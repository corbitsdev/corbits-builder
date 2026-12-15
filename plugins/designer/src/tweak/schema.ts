import { type } from "arktype";
import { quickDesigns } from "../design-application/quick-designs.ts";

// Stacks every viewer's system already has, so a tweak needs no font sheet.
export const FONTS = {
  system: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  serif: 'ui-serif, Georgia, "Times New Roman", serif',
  rounded: 'ui-rounded, "SF Pro Rounded", system-ui, sans-serif',
  mono: 'ui-monospace, "SF Mono", Menlo, Consolas, monospace',
} as const;

// How far each density scales the starter kit's spacing steps.
export const DENSITIES = { compact: 0.75, regular: 1, roomy: 1.25 } as const;

export const FONT_KEYS = Object.keys(FONTS) as (keyof typeof FONTS)[];
export const DENSITY_KEYS = Object.keys(
  DENSITIES,
) as (keyof typeof DENSITIES)[];

// The schema's bound below states the same maximum, since arktype reads its bounds as literals.
export const RADIUS_MAX_REM = 1.5;
export const RADIUS_STEP_REM = 0.125;

const Hex = /^#[0-9a-fA-F]{6}$/;

/** The person's changes to a design's look: a quick design's set over it, and single values. */
export const Tweaks = type({
  "+": "reject",
  "look?": type.enumerated(...quickDesigns.map((design) => design.id)),
  "primary?": Hex,
  "background?": Hex,
  "radius?": type("0 <= number <= 1.5").narrow(
    (rem, ctx) =>
      Number.isInteger(rem / RADIUS_STEP_REM) ||
      ctx.mustBe(`a multiple of ${String(RADIUS_STEP_REM)}`),
  ),
  "font?": type.enumerated(...FONT_KEYS),
  "density?": type.enumerated(...DENSITY_KEYS),
});
export type Tweaks = typeof Tweaks.infer;

// reset takes every change of the person's out of the design, whatever else the input holds.
export const Input = Tweaks.merge({
  design: "string > 0",
  "reset?": "true",
}).narrow(
  ({ design: _design, reset, ...change }, ctx) =>
    reset === true ||
    Object.keys(change).length > 0 ||
    ctx.mustBe("a change to the look, or reset"),
);
