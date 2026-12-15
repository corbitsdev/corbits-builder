import { type, type Type } from "arktype";

type TokenType =
  | "border"
  | "color"
  | "cubicBezier"
  | "dimension"
  | "duration"
  | "fontFamily"
  | "number"
  | "shadow";

// Keys are custom property names without the leading dashes.
export type Scheme = Readonly<Record<string, string>>;
export type Look = { light: Scheme; dark: Scheme };

// Each pattern allows one CSS value with no character that can end its declaration or rule.
const FONT_FAMILY = `("[A-Za-z0-9 -]{1,40}"|-?[A-Za-z][A-Za-z0-9-]{0,40}( [A-Za-z0-9-]{1,40}){0,3})`;
const HEX = "#[0-9a-fA-F]{3,8}";
const COLOR = `(${HEX}|color-mix\\(in srgb, ?${HEX} \\d{1,3}%, ?(black|white)\\))`;
const OFFSET = "(0|-?\\d{1,3}(\\.\\d{1,4})?(rem|px|em))";
const SHADOW = `(inset )?${OFFSET} ${OFFSET} ${OFFSET} ${OFFSET} ${COLOR}`;
const BEZIER_POINT = "-?\\d{1,3}(\\.\\d{1,4})?";
// A color token's name is its custom property's, so it must be one CSS reads as written.
export const COLOR_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
// The background is a light tone, so dark keeps its own when one value applies to both schemes.
const LIGHT_ONLY = new Set(["background"]);

const VALUE_CHECKS: Readonly<Record<TokenType, Type<string>>> = {
  border: type(
    new RegExp(
      `^\\d{1,3}(\\.\\d{1,4})?(rem|px|em) (solid|dashed|dotted) ${COLOR}$`,
    ),
  ),
  color: type(new RegExp(`^${COLOR}$`)),
  cubicBezier: type(
    new RegExp(`^cubic-bezier\\(${BEZIER_POINT}(, ${BEZIER_POINT}){3}\\)$`),
  ),
  dimension: type(/^(0|\d{1,3}(\.\d{1,4})?(rem|px|em))$/),
  duration: type(/^\d{1,5}(\.\d{1,4})?(ms|s)$/),
  fontFamily: type(new RegExp(`^${FONT_FAMILY}(, ?${FONT_FAMILY}){0,7}$`)),
  number: type(/^\d{1,4}(\.\d{1,4})?$/),
  shadow: type(new RegExp(`^${SHADOW}(, ${SHADOW}){0,3}$`)),
};

/** The font service's stylesheet endpoint. The policies of the pages that draw a design allow it. */
export const FONT_SERVICE = "https://fonts.googleapis.com/css2";
// CSS generic keywords and Apple system faces are not served by Google Fonts.
const SYSTEM_FONTS = new Set([
  "-apple-system",
  "blinkmacsystemfont",
  "cursive",
  "fantasy",
  "monospace",
  "sans-serif",
  "serif",
  "sf pro display",
  "sf pro text",
  "system-ui",
  "ui-monospace",
  "ui-sans-serif",
  "ui-serif",
]);
const REGULAR_WEIGHT = "400";

export const SPACE_STEPS: readonly number[] = [1, 2, 3, 4, 6, 8, 12, 16];

// A save writes these tweak tokens into the design stylesheet, so this set stays small.
const TOKEN_TYPES: ReadonlyMap<string, TokenType> = new Map([
  ["primary", "color"],
  ["primary-foreground", "color"],
  ["primary-active", "color"],
  ["ring", "color"],
  ["background", "color"],
  ["radius", "dimension"],
  ["font-sans", "fontFamily"],
  ["font-mono", "fontFamily"],
]);

// A theme file also sets the tokens that the designer themes and cards read. Any other name a look
// sets is a color token's.
const FILE_TOKEN_TYPES: ReadonlyMap<string, TokenType> = new Map([
  ...TOKEN_TYPES,
  ["radius-sm", "dimension"],
  ["radius-lg", "dimension"],
  ["radius-control", "dimension"],
  ["font-display", "fontFamily"],
  ["font-weight-heading", "number"],
  ["font-weight-body", "number"],
  ["font-weight-emphasis", "number"],
  ["font-size-body", "dimension"],
  ["font-size-display", "dimension"],
  ["line-height-heading", "number"],
  ["line-height-body", "number"],
  ["shadow-card", "shadow"],
  ["material-blur", "dimension"],
  ["material-saturation", "number"],
  ["material-fill", "color"],
  ["material-rim", "border"],
  ["material-highlight", "shadow"],
  ["material-elevation", "shadow"],
  ["duration-micro", "duration"],
  ["duration-standard", "duration"],
  ["duration-large", "duration"],
  ["ease-out", "cubicBezier"],
  ["ease-in-out", "cubicBezier"],
  ...SPACE_STEPS.map((step): [string, TokenType] => [
    `space-${String(step)}`,
    "dimension",
  ]),
]);

// ArkType cannot infer a shape built from a table, so the return type states it.
function valuesOf(
  tokenTypes: ReadonlyMap<string, TokenType>,
): Type<Record<string, string>> {
  const checks: Record<string, Type<string>> = {};
  for (const [name, kind] of tokenTypes)
    checks[`${name}?`] = VALUE_CHECKS[kind];
  return type({ "+": "reject", ...checks });
}

function fitsName(name: string, value: string) {
  const kind = FILE_TOKEN_TYPES.get(name);
  if (kind !== undefined) return VALUE_CHECKS[kind].allows(value);
  return COLOR_NAME.test(name) && VALUE_CHECKS.color.allows(value);
}

export const TokenValues = valuesOf(TOKEN_TYPES);
export type TokenValues = typeof TokenValues.infer;

export const FileTokenValues = type({ "[string]": "string" }).narrow(
  (scheme, ctx) =>
    Object.entries(scheme).every(([name, value]) => fitsName(name, value)) ||
    ctx.mustBe("look tokens each a value of their name's type"),
);

function leadFamily(stack: string | undefined) {
  const lead = stack?.split(",")[0]?.trim().replaceAll('"', "");
  if (lead === undefined || lead === "" || SYSTEM_FONTS.has(lead.toLowerCase()))
    return undefined;
  return lead;
}

function addWeight(
  weights: Map<string, Set<string>>,
  family: string | undefined,
  weight: string,
) {
  if (family === undefined) return;
  weights.set(family, (weights.get(family) ?? new Set()).add(weight));
}

/**
 * One font-service stylesheet URL per lead heading and body family across the schemes, at its
 * heading, body, and emphasis weights. Emitting one URL per family lets every valid Google Font
 * load even if a custom non-Google face returns HTTP 400.
 */
export function fontSheetsOf(schemes: readonly Scheme[]): string[] {
  const weights = new Map<string, Set<string>>();
  for (const scheme of schemes) {
    const heading = scheme["font-weight-heading"] ?? REGULAR_WEIGHT;
    const body = scheme["font-weight-body"] ?? REGULAR_WEIGHT;
    const emphasis = scheme["font-weight-emphasis"];
    const bodyFamily = leadFamily(scheme["font-sans"]);
    addWeight(weights, leadFamily(scheme["font-display"]), heading);
    addWeight(weights, bodyFamily, body);
    if (emphasis !== undefined) addWeight(weights, bodyFamily, emphasis);
  }
  const sheets: string[] = [];
  for (const [family, held] of weights) {
    const sorted = [...held].sort((a, b) => Number(a) - Number(b));
    sheets.push(
      `${FONT_SERVICE}?family=${family.replaceAll(" ", "+")}:wght@${sorted.join(";")}&display=swap`,
    );
  }
  return sheets;
}

function declarations(scheme: Scheme) {
  return Object.entries(scheme)
    .map(([name, value]) => `--${name}:${value}!important`)
    .join(";");
}

export function lookLayer(tokens: Scheme): Look {
  const dark: Record<string, string> = {};
  for (const [name, value] of Object.entries(tokens))
    if (!LIGHT_ONLY.has(name)) dark[name] = value;
  return { light: tokens, dark };
}

/**
 * Each scheme is checked again, so no value can end its rule, whoever built the look. Declarations
 * are important because the system-dark rule of a theme outranks a plain selector. The light rule
 * stays out of system dark, so a token that dark does not set keeps the theme's dark value.
 */
export function overrideCss(look: Look): string {
  const light = declarations(FileTokenValues.assert(look.light));
  const dark = declarations(FileTokenValues.assert(look.dark));
  const rules: string[] = [];
  if (light.length > 0)
    rules.push(
      `@media not (prefers-color-scheme:dark){:root:not(.dark){${light}}}`,
      `:root.light{${light}}`,
    );
  if (dark.length > 0)
    rules.push(
      `.dark{${dark}}`,
      `@media (prefers-color-scheme:dark){:root:not(.light){${dark}}}`,
    );
  return rules.join("");
}
