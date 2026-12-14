import { getLogger } from "@corbits-builder/log";
import type { DesignBuilder } from "@corbits-builder/plugin";
import {
  FONT_SERVICE,
  fontSheetsOf,
  lookLayer,
  readTokenSet,
  type Look,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
import { digest } from "../lib/digest.ts";

// The mockup's stylesheet as the designer keys it in .builder and the design bundle keys it.
export const DESIGN_STYLES = "designs/styles.css";

export const COMMENT = /\/\*[\s\S]*?\*\//g;
// Each innermost rule: its prelude back to the previous brace, and its body.
export const RULE = /([^{}]*)\{([^{}]*)\}/g;
const TOKEN_HASH_LENGTH = 16;
const TOKEN_MARKER = /^\/\* builder-tokens: [a-f0-9]+ \*\/\r?\n?/gm;
const FONT_IMPORT_PREFIX = `@import url("${FONT_SERVICE}?`;
const LIGHT_SELECTORS = new Set([":root"]);
// The system-dark rule only appears inside @media (prefers-color-scheme: dark).
const DARK_SELECTORS = new Set([".dark", ":root:not(.dark):not(.light)"]);
// A set of design tokens does not hold these colors. Each one derives from the set's own tokens, so
// no value of a theme or starter stays beside the set. The pressed and focus tones darken primary, as
// the mockup's look tweaks do. The other colors take the nearest token that a set holds.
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
  // The hub ignores the whole saved set, because a partly applied set would look like the person's
  // design. The log omits the content of the set.
  log.warn(
    "The project's {sets} and {use} are not a set of design tokens with the one in use; the design starts from its plain theme",
    names,
  );
  return css;
}

function tokenMarker(look: Look): string {
  return `/* builder-tokens: ${digest(look).slice(0, TOKEN_HASH_LENGTH)} */`;
}

// A draft stamped with the active token set's marker keeps designer and user edits.
// A draft without that marker came from another set or updated tokens, so re-seed it cleanly.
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
  if (css.includes(tokenMarker(read.look)))
    return withFontSheets(css, read.look);
  return setTokenSet(css, read.look);
}

// An empty scheme keeps the design's own values.
function withDerived(scheme: Scheme): Scheme {
  if (Object.keys(scheme).length === 0) return scheme;
  return { ...SET_DERIVED, ...scheme };
}

function stripFontImports(css: string): string {
  let rest = css;
  while (rest.startsWith(FONT_IMPORT_PREFIX)) {
    const end = rest.indexOf('");');
    if (end === -1) break;
    let next = end + 3;
    if (rest[next] === "\r") next += 1;
    if (rest[next] === "\n") next += 1;
    rest = rest.slice(next);
  }
  return rest;
}

// CSS ignores an @import after any rule, so the set's font sheets lead the stylesheet, in place of
// any an earlier set put there.
function withFontSheets(css: string, look: Look): string {
  const body = stripFontImports(css);
  const imports = fontSheetsOf([look.light, look.dark]).map(
    (sheet) => `@import url("${sheet}");`,
  );
  if (imports.length === 0) return body;
  return `${imports.join("\n")}\n${body}`;
}

function setTokenSet(css: string, look: Look): string {
  const { light, dark } = look;
  const styled = setLookTokens(
    stripFontImports(css).replace(TOKEN_MARKER, ""),
    {
      light: withDerived(light),
      dark: withDerived(dark),
    },
  );
  return withFontSheets(`${tokenMarker(look)}\n${styled}`, look);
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
  if (hasRoot) return next;
  return `:root {${setDeclarations("", light)}}\n${next}`;
}
