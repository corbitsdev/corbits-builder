import { type, type Type } from "arktype";
import { Json, JsonObject } from "./plugin-settings.ts";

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
const COLOR_NAME = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
// The background is a light tone, so dark keeps its own when one value applies to both schemes.
const LIGHT_ONLY = new Set(["background"]);
// A W3C alias: the whole value is the dotted path of another token in braces.
const REFERENCE = /^\{([^{}]+)\}$/;
const SCHEMES = new Set(["light", "dark"]);
// Groups whose tokens are per scheme, by the prefix each gives its custom properties.
const SCHEME_GROUPS: ReadonlyMap<string, string> = new Map([
  ["color", ""],
  ["material", "material-"],
  ["shadow", "shadow-"],
]);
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

// The tokens a look reads the same in both schemes, by path, as the custom property each sets.
// Color and shadow tokens are per scheme: color.light.nav sets nav and shadow.light.card sets
// shadow-card.
export const SPACE_STEPS: readonly number[] = [1, 2, 3, 4, 6, 8, 12, 16];
const SHARED_PROPERTIES: ReadonlyMap<string, string> = new Map([
  ["font.family.heading", "font-display"],
  ["font.family.body", "font-sans"],
  ["font.weight.heading", "font-weight-heading"],
  ["font.weight.body", "font-weight-body"],
  ["font.weight.emphasis", "font-weight-emphasis"],
  ["font.size.body", "font-size-body"],
  ["font.size.display", "font-size-display"],
  ["font.lineHeight.heading", "line-height-heading"],
  ["font.lineHeight.body", "line-height-body"],
  ["radius.md", "radius"],
  ["radius.sm", "radius-sm"],
  ["radius.lg", "radius-lg"],
  ["radius.control", "radius-control"],
  ["material.blur", "material-blur"],
  ["material.saturation", "material-saturation"],
  ["motion.duration.micro", "duration-micro"],
  ["motion.duration.standard", "duration-standard"],
  ["motion.duration.large", "duration-large"],
  ["motion.easing.out", "ease-out"],
  ["motion.easing.in-out", "ease-in-out"],
  ...SPACE_STEPS.map((step): [string, string] => [
    `space.${String(step)}`,
    `space-${String(step)}`,
  ]),
]);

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

export const TokenValues = valuesOf(TOKEN_TYPES);
export type TokenValues = typeof TokenValues.infer;
const FileTokenValues = type({ "[string]": "string" }).narrow(
  (scheme, ctx) =>
    Object.entries(scheme).every(([name, value]) => fitsName(name, value)) ||
    ctx.mustBe("look tokens each a value of their name's type"),
);

// The hex fallback of a W3C Design Tokens color must agree with its sRGB components.
const FileColor = type({
  "+": "reject",
  colorSpace: "'srgb'",
  components: type("0 <= number <= 1").array().exactlyLength(3),
  "alpha?": "0 <= number <= 1",
  "hex?": /^#[0-9a-fA-F]{6}$/,
}).narrow(
  (color, ctx) =>
    color.hex === undefined ||
    color.hex.toLowerCase() === hexOf(color.components) ||
    ctx.mustBe("a hex that matches its components"),
);
const Dimension = type({
  "+": "reject",
  value: "number",
  unit: "'px' | 'rem'",
});
const ShadowLayer = type({
  "+": "reject",
  color: FileColor,
  offsetX: Dimension,
  offsetY: Dimension,
  blur: Dimension,
  spread: Dimension,
  "inset?": "boolean",
});
type ShadowLayer = typeof ShadowLayer.infer;
// Each token as the W3C format types it, once its references are resolved.
const FileToken = type({ $type: "'color'", $value: FileColor })
  .or({ $type: "'dimension'", $value: Dimension })
  .or({
    $type: "'fontFamily'",
    $value: type("string > 0").or(type("string > 0").array().atLeastLength(1)),
  })
  .or({ $type: "'fontWeight'", $value: "1 <= number <= 1000" })
  .or({ $type: "'number'", $value: "number" })
  .or({
    $type: "'shadow'",
    $value: ShadowLayer.or(ShadowLayer.array().atLeastLength(1)),
  })
  .or({
    $type: "'border'",
    $value: {
      "+": "reject",
      color: FileColor,
      width: Dimension,
      style: "string > 0",
    },
  })
  .or({
    $type: "'duration'",
    $value: { "+": "reject", value: "number >= 0", unit: "'ms' | 's'" },
  })
  .or({
    $type: "'cubicBezier'",
    $value: type("number").array().exactlyLength(4),
  });
type FileToken = typeof FileToken.infer;

/** What a design says of itself beyond its tokens: its home scheme and its layout, in words. */
const DesignNotes = type({
  "+": "reject",
  home: "'light' | 'dark'",
  layout: {
    "+": "reject",
    navigation: "string > 0",
    color: "string > 0",
    surfaces: "string > 0",
    density: "string > 0",
  },
});
export type DesignNotes = typeof DesignNotes.infer;

/**
 * A theme stored as W3C Design Tokens (designtokens.org/tr/2025.10), grouped: colors and shadows
 * under light and dark, and the rest once. Every group is optional, so a palette or a font pairing
 * is a file of its own. Checked as the look it reads into, so a file this accepts always reads.
 */
export const ThemeTokenFile = type({
  "+": "reject",
  $description: "string > 0",
  "$extensions?": { "[string]": Json, "dev.corbits.builder?": DesignNotes },
  "color?": JsonObject,
  "font?": JsonObject,
  "material?": JsonObject,
  "motion?": JsonObject,
  "radius?": JsonObject,
  "shadow?": JsonObject,
  "space?": JsonObject,
}).narrow((file, ctx) => {
  let look: Look;
  try {
    look = lookOf(file);
  } catch (error) {
    if (!(error instanceof TokenFileError)) throw error;
    return ctx.mustBe(`a token file that reads into a look (${error.message})`);
  }
  return (
    (FileTokenValues.allows(look.light) && FileTokenValues.allows(look.dark)) ||
    ctx.mustBe("a token file whose look CSS can hold as written")
  );
});
export type ThemeTokenFile = typeof ThemeTokenFile.infer;

// A project keeps its design tokens as named sets, so a second set later needs no migration.
export const TokenSets = type({ "[string]": JsonObject });

/** The parsed look of the set in use, with optional design notes. */
export type TokenSetRead =
  | { look: Look; notes?: DesignNotes }
  | { reason: "no sets" | "no set in use" | "set missing" }
  | { reason: "not a map" | "invalid file"; summary: string };

type RawToken = { $type: Json | undefined; $value: Json };
type Color = typeof FileColor.infer;

// A token file that cannot read into a look, by the path of the token at fault.
class TokenFileError extends Error {}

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

function byte(unit: number) {
  return Math.round(unit * 255)
    .toString(16)
    .padStart(2, "0");
}

function hexOf(components: readonly number[]) {
  return `#${components.map(byte).join("")}`;
}

function fontName(name: string) {
  if (/\s/.test(name)) return `"${name}"`;
  return name;
}

function colorCss({ alpha, components }: Color) {
  if (alpha === undefined || alpha === 1) return hexOf(components);
  return `${hexOf(components)}${byte(alpha)}`;
}

function dimensionCss({ value, unit }: { value: number; unit: string }) {
  return `${String(value)}${unit}`;
}

function shadowCss(layer: ShadowLayer) {
  const { offsetX, offsetY, blur, spread } = layer;
  const parts = [offsetX, offsetY, blur, spread].map(dimensionCss);
  const css = `${parts.join(" ")} ${colorCss(layer.color)}`;
  if (layer.inset === true) return `inset ${css}`;
  return css;
}

function cssOf(token: FileToken): string {
  if (token.$type === "color") return colorCss(token.$value);
  if (token.$type === "dimension" || token.$type === "duration")
    return dimensionCss(token.$value);
  if (token.$type === "cubicBezier")
    return `cubic-bezier(${token.$value.join(", ")})`;
  if (token.$type === "fontFamily")
    return [token.$value].flat().map(fontName).join(", ");
  if (token.$type === "fontWeight" || token.$type === "number")
    return String(token.$value);
  if (token.$type === "shadow")
    return [token.$value].flat().map(shadowCss).join(", ");
  const { width, style, color } = token.$value;
  return `${dimensionCss(width)} ${style} ${colorCss(color)}`;
}

// Every token under a group by its dotted path, with the type it states or takes from its group.
function collect(
  node: unknown,
  path: string,
  inherited: Json | undefined,
  into: Map<string, RawToken>,
) {
  if (!JsonObject.allows(node))
    throw new TokenFileError(`${path} is no group or token`);
  const $type = node.$type ?? inherited;
  if (node.$value !== undefined) {
    into.set(path, { $type, $value: node.$value });
    return;
  }
  for (const [key, child] of Object.entries(node))
    if (!key.startsWith("$")) collect(child, `${path}.${key}`, $type, into);
}

function aliased(
  value: string,
  raw: ReadonlyMap<string, RawToken>,
  seen: ReadonlySet<string>,
): Json {
  const path = REFERENCE.exec(value)?.[1];
  if (path === undefined) return value;
  const target = raw.get(path);
  if (target === undefined || seen.has(path))
    throw new TokenFileError(`${value} names no token it can resolve`);
  return resolved(target.$value, raw, new Set([...seen, path]));
}

// The value with each reference, whole or inside it, replaced by the value it names.
function resolved(
  value: Json,
  raw: ReadonlyMap<string, RawToken>,
  seen: ReadonlySet<string>,
): Json {
  if (typeof value === "string") return aliased(value, raw, seen);
  if (Array.isArray(value))
    return value.map((part) => resolved(part, raw, seen));
  if (!JsonObject.allows(value)) return value;
  const parts: Record<string, Json> = {};
  for (const [key, part] of Object.entries(value))
    parts[key] = resolved(part, raw, seen);
  return parts;
}

function tokensOf(file: Readonly<Record<string, unknown>>) {
  const raw = new Map<string, RawToken>();
  for (const [group, node] of Object.entries(file))
    if (!group.startsWith("$")) collect(node, group, undefined, raw);
  const tokens = new Map<string, FileToken>();
  for (const [path, { $type, $value }] of raw) {
    const token = FileToken({
      $type,
      $value: resolved($value, raw, new Set([path])),
    });
    if (token instanceof type.errors)
      throw new TokenFileError(`${path}: ${token.summary}`);
    tokens.set(path, token);
  }
  return tokens;
}

// The scheme and custom property of a color, shadow or material token, by its path.
function schemeProperty(path: string) {
  const [group, scheme, name, ...deeper] = path.split(".");
  if (group === undefined) return undefined;
  const prefix = SCHEME_GROUPS.get(group);
  if (prefix === undefined) return undefined;
  if (
    scheme === undefined ||
    !SCHEMES.has(scheme) ||
    name === undefined ||
    !COLOR_NAME.test(name) ||
    deeper.length > 0
  )
    throw new TokenFileError(`${path} is no light or dark ${group} token`);
  return { scheme, property: `${prefix}${name}` };
}

function lookOf(file: Readonly<Record<string, unknown>>): Look {
  const light: Record<string, string> = {};
  const dark: Record<string, string> = {};
  const shared: Record<string, string> = {};
  for (const [path, token] of tokensOf(file)) {
    const property = SHARED_PROPERTIES.get(path);
    if (property !== undefined) {
      shared[property] = cssOf(token);
      continue;
    }
    const placed = schemeProperty(path);
    if (placed === undefined) continue;
    let scheme = light;
    if (placed.scheme === "dark") scheme = dark;
    scheme[placed.property] = cssOf(token);
  }
  if (Object.keys(dark).length === 0)
    return { light: { ...light, ...shared }, dark };
  return { light: { ...light, ...shared }, dark: { ...dark, ...shared } };
}

/** A file with no dark colors leaves the dark scheme to the design. */
export function fromTokenFile(file: unknown): Look {
  return lookOf(ThemeTokenFile.assert(file));
}

/** The home scheme and layout a design's file states of itself, when it states them. */
export function designNotesOf(file: ThemeTokenFile): DesignNotes | undefined {
  return file.$extensions?.["dev.corbits.builder"];
}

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

function absent(value: unknown) {
  return value === undefined || value === null;
}

export function readTokenSet(saved: {
  sets: unknown;
  use: unknown;
}): TokenSetRead {
  if (absent(saved.sets)) return { reason: "no sets" };
  if (absent(saved.use)) return { reason: "no set in use" };
  const sets = TokenSets(saved.sets);
  if (sets instanceof type.errors)
    return { reason: "not a map", summary: sets.summary };
  if (typeof saved.use !== "string" || !Object.hasOwn(sets, saved.use))
    return { reason: "set missing" };
  const file = ThemeTokenFile(sets[saved.use]);
  if (file instanceof type.errors)
    return { reason: "invalid file", summary: file.summary };
  const notes = designNotesOf(file);
  if (notes === undefined) return { look: lookOf(file) };
  return { look: lookOf(file), notes };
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
