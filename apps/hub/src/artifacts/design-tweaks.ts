import { getLogger } from "@intx/log";
import type { DesignBuilder } from "@corbits-builder/plugin";
import { customProperties } from "@corbits-builder/schemas/stylesheet";
import {
  isTweakToken,
  lookLayer,
  readTokenSet,
  type Look,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";

// The mockup's stylesheet as the designer keys it in .builder and the design bundle keys it.
export const DESIGN_STYLES = "designs/styles.css";

export const COMMENT = /\/\*[\s\S]*?\*\//g;
// Each innermost rule: its prelude back to the previous brace, and its body.
export const RULE = /([^{}]*)\{([^{}]*)\}/g;
const LIGHT_SELECTORS = new Set([":root"]);
// The system-dark rule only appears inside @media (prefers-color-scheme: dark).
const DARK_SELECTORS = new Set([".dark", ":root:not(.dark):not(.light)"]);
// A set of design tokens leaves these colors out, so each comes from the set's own tokens and no
// theme's or starter's value survives beside the set, read in whichever scheme the rule sets. The
// pressed and focus tones darken primary as the mockup's look tweaks do; the rest take the nearest
// token a set holds.
const SET_DERIVED: Readonly<Record<string, string>> = {
  "card-foreground": "var(--foreground)",
  popover: "var(--card)",
  "popover-foreground": "var(--foreground)",
  "primary-active": "color-mix(in srgb, var(--primary) 85%, black)",
  secondary: "var(--card)",
  "secondary-foreground": "var(--foreground)",
  muted: "var(--card)",
  accent: "var(--card)",
  "accent-foreground": "var(--foreground)",
  destructive: "var(--warning)",
  "destructive-foreground": "var(--warning-foreground)",
  input: "var(--muted-foreground)",
  ring: "color-mix(in srgb, var(--primary) 70%, black)",
};

type DesignTokenValues = NonNullable<DesignBuilder["tokens"]>;

const log = getLogger(["corbits-builder", "hub", "design-tweaks"]);

// An existing declaration keeps its place and gets the new value; a missing one is added last.
function setDeclarations(
  body: string,
  tokens: Readonly<Record<string, string>>,
) {
  let next = body;
  for (const [name, value] of Object.entries(tokens)) {
    const declaration = new RegExp(
      `${COMMENT.source}|(?<![\\w-])(--${name}\\s*:)[^;]*?(?=\\s*(?:;|$))`,
      "g",
    );
    let found = false;
    next = next.replace(declaration, (match, property?: string) => {
      if (property === undefined || found) return match;
      found = true;
      return `${property} ${value}`;
    });
    if (!found) {
      const trimmed = next.trimEnd();
      const separator = trimmed === "" || trimmed.endsWith(";") ? "" : ";";
      next = `${trimmed}${separator}\n  --${name}: ${value};\n`;
    }
  }
  return next;
}

/**
 * Sets each custom property as the live preview applies it: every token in each :root rule (one
 * is put first when there is none) and all but the light-only ones in each .dark and system-dark
 * rule. Token names are the contract's fixed keys.
 */
export function setThemeTokens(
  css: string,
  tokens: Readonly<Record<string, string>>,
): string {
  return setLookTokens(css, lookLayer(tokens));
}

// The saved set is not used at all, since a half-set sheet would pass for the person's design. Its
// content stays out of the log.
function plainTheme(css: string, names: DesignTokenValues) {
  log.warn(
    "The project's {sets} and {use} are not a set of design tokens with the one in use; the design starts from its plain theme",
    names,
  );
  return css;
}

/**
 * A fresh design's stylesheet in the project's set of design tokens in use, by the values that
 * name it: the set's light tokens in each :root rule and its dark ones, when it has any, in each dark
 * rule. With no set in use, or a saved one that is not a set of design tokens, the theme as it is.
 */
export function seedTokenSet(
  css: string,
  values: Readonly<Record<string, unknown>>,
  names: DesignTokenValues,
): string {
  const read = readTokenSet({
    sets: values[names.sets],
    use: values[names.use],
  });
  if ("look" in read) return setTokenSet(css, read.look);
  if (read.reason === "no sets" || read.reason === "no set in use") return css;
  return plainTheme(css, names);
}

// A tweak never writes a token outside the tweaked ones, so a set's other tokens tell its draft.
function holdsScheme(css: string, selector: string, scheme: Scheme) {
  const held = customProperties(css, selector);
  return Object.entries(scheme).every(
    ([name, value]) => isTweakToken(name) || held?.get(name) === value,
  );
}

/**
 * A continued draft's stylesheet in the project's set of design tokens in use: as it stands while
 * it holds that set, so the person's tweaks stay, else with the set written over it, since the
 * person chose another set after the draft was made.
 */
export function continueTokenSet(
  css: string,
  values: Readonly<Record<string, unknown>>,
  names: DesignTokenValues,
): string {
  const read = readTokenSet({
    sets: values[names.sets],
    use: values[names.use],
  });
  if (!("look" in read)) return css;
  const { light, dark } = read.look;
  if (holdsScheme(css, ":root", light) && holdsScheme(css, ".dark", dark))
    return css;
  return setTokenSet(css, read.look);
}

// A scheme the set leaves empty stays the design's own.
function withDerived(scheme: Scheme): Scheme {
  if (Object.keys(scheme).length === 0) return scheme;
  return { ...SET_DERIVED, ...scheme };
}

function setTokenSet(css: string, { light, dark }: Look): string {
  return setLookTokens(css, {
    light: withDerived(light),
    dark: withDerived(dark),
  });
}

function setLookTokens(css: string, { light, dark }: Look): string {
  let hasRoot = false;
  const next = css.replace(RULE, (rule, prelude: string, body: string) => {
    const selector =
      prelude.replace(COMMENT, "").split(";").at(-1)?.trim() ?? "";
    const scheme = LIGHT_SELECTORS.has(selector)
      ? light
      : DARK_SELECTORS.has(selector)
        ? dark
        : undefined;
    if (selector === ":root") hasRoot = true;
    return scheme ? `${prelude}{${setDeclarations(body, scheme)}}` : rule;
  });
  return hasRoot ? next : `:root {${setDeclarations("", light)}}\n${next}`;
}
