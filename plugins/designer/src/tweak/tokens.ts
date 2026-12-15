import {
  lookLayer,
  overrideCss,
  SPACE_STEPS,
} from "@corbits-builder/schemas/theme-tokens";
import { quickDesignById } from "../design-application/quick-designs.ts";
import { fontImports, setRules } from "../token-css.ts";
import { DENSITIES, FONTS, Tweaks } from "./schema.ts";

// The person's changes sit in two marked blocks of tokens.css, so a later change replaces them and
// leaves the design's own tokens as the designer wrote them. The head opens the file, since font
// sheets only load from there, and keeps the changes themselves to build on.
const HEAD = "/* The person's look tweaks: ";
const HEAD_END = "/* End of the person's font sheets. */";
const TAIL = "/* The person's look tweaks. */";
const TAIL_END = "/* End of the person's look tweaks. */";
const SPACE_PX = 4;

function readableOn(hex: string): string {
  const [r, g, b] = [1, 3, 5].map(
    (at) => parseInt(hex.slice(at, at + 2), 16) / 255,
  ) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b > 0.55 ? "#1a1718" : "#ffffff";
}

/** The custom properties the person's single values set, by name without their dashes. */
function tokensOf(tweaks: Tweaks): Record<string, string> {
  const tokens: Record<string, string> = {};
  const { primary, background, radius, font, density } = tweaks;
  if (primary !== undefined) {
    tokens["primary"] = primary;
    tokens["primary-foreground"] = readableOn(primary);
    tokens["primary-active"] = `color-mix(in srgb, ${primary} 85%, black)`;
    tokens["ring"] = `color-mix(in srgb, ${primary} 70%, black)`;
  }
  if (background !== undefined) tokens["background"] = background;
  if (radius !== undefined) tokens["radius"] = `${String(radius)}rem`;
  if (font !== undefined) tokens["font-sans"] = FONTS[font];
  // Regular leaves the design's own spacing, which a theme may set apart from the kit's.
  if (density !== undefined && density !== "regular")
    for (const step of SPACE_STEPS)
      tokens[`space-${String(step)}`] =
        `${String(step * SPACE_PX * DENSITIES[density])}px`;
  return tokens;
}

function between(css: string, start: string, end: string) {
  const from = css.indexOf(start);
  if (from === -1) return undefined;
  const to = css.indexOf(end, from);
  if (to === -1)
    throw new Error(
      `tokens.css has "${start}" without "${end}", so the person's look tweaks cannot be found.`,
    );
  return { from, to: to + end.length };
}

/** The changes tokens.css holds, and the design's own tokens around where they go. */
export function tweaksIn(css: string) {
  let tweaks: Tweaks = {};
  let rest = css;
  const head = between(css, HEAD, HEAD_END);
  if (head?.from === 0) {
    const saved = css.slice(HEAD.length, css.indexOf(" */", HEAD.length));
    tweaks = Tweaks.assert(JSON.parse(saved));
    rest = css.slice(head.to).replace(/^\n/, "");
  }
  const tail = between(rest, TAIL, TAIL_END);
  if (tail === undefined) return { tweaks, before: rest.trimEnd(), after: "" };
  return {
    tweaks,
    before: rest.slice(0, tail.from).trimEnd(),
    after: rest.slice(tail.to).replace(/^\n/, ""),
  };
}

/**
 * tokens.css with the person's changes: these over the ones it holds, or none after a reset. A
 * quick design's set goes first and single values after it, so a color they pick wins over the
 * set's, and every single value is important, so it wins over the design's system-dark rule.
 */
export function tweakedTokens(css: string, change: Tweaks | "reset") {
  const { tweaks, before, after } = tweaksIn(css);
  // Taking a quick design starts the look over from it, so earlier single values go with it.
  let merged: Tweaks = {};
  if (change !== "reset")
    merged = change.look === undefined ? { ...tweaks, ...change } : change;
  if (Object.keys(merged).length === 0)
    return { css: `${before}\n${after}`, tweaks: merged };
  const set =
    merged.look === undefined ? undefined : quickDesignById(merged.look)?.look;
  if (merged.look !== undefined && set === undefined)
    throw new Error(`${merged.look} is not a quick design`);
  const imports = set === undefined ? [] : fontImports(set);
  const head = [`${HEAD}${JSON.stringify(merged)} */`, ...imports, HEAD_END];
  const values = overrideCss(lookLayer(tokensOf(merged)));
  const tail = [
    TAIL,
    ...(set === undefined ? [] : setRules(set)),
    ...(values === "" ? [] : [values]),
    TAIL_END,
  ];
  return {
    css: `${head.join("\n")}\n${before}\n\n${tail.join("\n")}\n${after}`,
    tweaks: merged,
  };
}
