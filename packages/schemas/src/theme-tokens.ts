import { type, type Type } from "arktype";
import { JsonObject } from "./plugin-settings.ts";

type TokenType = "color" | "dimension" | "fontFamily";
// Custom properties by name, without their leading dashes.
export type Scheme = Readonly<Record<string, string>>;
export type Look = { light: Scheme; dark: Scheme };

// Each value is one CSS token value with no character that could end its declaration or rule.
const FONT_FAMILY = `("[A-Za-z0-9 -]{1,40}"|-?[A-Za-z][A-Za-z0-9-]{0,40}( [A-Za-z0-9-]{1,40}){0,3})`;
const HEX = "#[0-9a-fA-F]{3,8}";
// The background is a light-scheme tone, so one value set for both schemes leaves dark its own.
const LIGHT_ONLY = new Set(["background"]);
const VALUE_CHECKS: Readonly<Record<TokenType, Type<string>>> = {
  color: type(
    new RegExp(
      `^(${HEX}|color-mix\\(in srgb, ?${HEX} \\d{1,3}%, ?(black|white)\\))$`,
    ),
  ),
  dimension: type(/^(0|\d{1,3}(\.\d{1,4})?(rem|px|em))$/),
  fontFamily: type(new RegExp(`^${FONT_FAMILY}(, ?${FONT_FAMILY}){0,7}$`)),
};

// The look tokens a person tweaks over a design, by name, as their custom properties are named
// without the leading dashes. A save writes them into the design's stylesheet, so the set stays small.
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
// The tokens a theme file sets: the tweaked ones, the rest the designer's themes read, and nav, the
// quick designs' sidebar tone.
const FILE_TOKEN_TYPES: ReadonlyMap<string, TokenType> = new Map([
  ...TOKEN_TYPES,
  ["foreground", "color"],
  ["card", "color"],
  ["card-foreground", "color"],
  ["popover", "color"],
  ["popover-foreground", "color"],
  ["secondary", "color"],
  ["secondary-foreground", "color"],
  ["muted", "color"],
  ["muted-foreground", "color"],
  ["accent", "color"],
  ["accent-foreground", "color"],
  ["destructive", "color"],
  ["destructive-foreground", "color"],
  ["success", "color"],
  ["success-foreground", "color"],
  ["warning", "color"],
  ["warning-foreground", "color"],
  ["border", "color"],
  ["input", "color"],
  ["nav", "color"],
  ["radius-sm", "dimension"],
  ["radius-lg", "dimension"],
  ["font-display", "fontFamily"],
]);

// Built from a table, so ArkType cannot infer the shape; it is stated instead.
function valuesOf(
  tokenTypes: ReadonlyMap<string, TokenType>,
): Type<Record<string, string>> {
  const checks: Record<string, Type<string>> = {};
  for (const [name, kind] of tokenTypes)
    checks[`${name}?`] = VALUE_CHECKS[kind];
  return type({ "+": "reject", ...checks });
}

export const isTweakToken = (name: string) => TOKEN_TYPES.has(name);

// The tokens a person tweaks, each value checked as its token's type.
export const TokenValues = valuesOf(TOKEN_TYPES);
export type TokenValues = typeof TokenValues.infer;
// Every token a theme file sets, checked the same way, for a look read from one.
const FileTokenValues = valuesOf(FILE_TOKEN_TYPES);

// A W3C Design Tokens color: sRGB components from 0 to 1, and a hex fallback that must agree.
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
const FileToken = type({ "+": "reject", $type: "'color'", $value: FileColor })
  .or({
    "+": "reject",
    $type: "'dimension'",
    $value: { "+": "reject", value: "number >= 0", unit: "'px' | 'rem'" },
  })
  .or({
    "+": "reject",
    $type: "'fontFamily'",
    $value: type("string > 0").or(type("string > 0").array().atLeastLength(1)),
  })
  // Checked as the CSS it reads into, so a file this accepts always reads into a look.
  .narrow(
    (token, ctx): boolean =>
      VALUE_CHECKS[token.$type].allows(cssOf(token)) ||
      ctx.mustBe(`a ${token.$type} token CSS can hold as written`),
  );
type FileToken = typeof FileToken.infer;
// One scheme's tokens, flat, each named as its custom property and typed as that token is.
const FileScheme = type({ "[string]": FileToken }).narrow(
  (tokens, ctx) =>
    Object.entries(tokens).every(
      ([name, token]) => FILE_TOKEN_TYPES.get(name) === token.$type,
    ) || ctx.mustBe("look tokens each of their name's type"),
);

/** A theme stored as W3C Design Tokens (designtokens.org/tr/2025.10): light, and dark if it differs. */
export const ThemeTokenFile = type({
  "+": "reject",
  $description: "string > 0",
  light: FileScheme,
  "dark?": FileScheme,
});
export type ThemeTokenFile = typeof ThemeTokenFile.infer;

// A project keeps its design tokens as named sets, so a later second set needs no migration of
// what is saved now.
export const TokenSets = type({ "[string]": JsonObject });

/**
 * A project's saved token sets read for one set: its look, or why there is none. A set id is
 * either the one asked for or the one in use.
 */
export type TokenSetRead =
  | { id: string; look: Look }
  | { reason: "no sets" | "no set in use" | "set missing" }
  | { reason: "not a map" | "invalid file"; summary: string };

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

function cssOf(token: FileToken): string {
  if (token.$type === "dimension")
    return `${String(token.$value.value)}${token.$value.unit}`;
  if (token.$type === "fontFamily")
    return [token.$value].flat().map(fontName).join(", ");
  const { alpha, components } = token.$value;
  if (alpha === undefined || alpha === 1) return hexOf(components);
  return `${hexOf(components)}${byte(alpha)}`;
}

function schemeOf(tokens: Readonly<Record<string, FileToken>> | undefined) {
  if (tokens === undefined) return {};
  const scheme: Record<string, string> = {};
  for (const [name, token] of Object.entries(tokens))
    scheme[name] = cssOf(token);
  return scheme;
}

function lookOf({ light, dark }: ThemeTokenFile): Look {
  return { light: schemeOf(light), dark: schemeOf(dark) };
}

/** A theme token file as a look; a file with no dark group leaves dark to the design. */
export function fromTokenFile(file: unknown): Look {
  return lookOf(ThemeTokenFile.assert(file));
}

function absent(value: unknown) {
  return value === undefined || value === null;
}

/**
 * The look of one of a project's saved token sets, by the two values as stored: the map of sets
 * and the id of the set in use. With no id given, the set in use is read.
 */
export function readTokenSet(
  saved: { sets: unknown; use: unknown },
  id?: string,
): TokenSetRead {
  if (absent(saved.sets)) return { reason: "no sets" };
  const chosen = id ?? saved.use;
  if (absent(chosen)) return { reason: "no set in use" };
  const sets = TokenSets(saved.sets);
  if (sets instanceof type.errors)
    return { reason: "not a map", summary: sets.summary };
  if (typeof chosen !== "string" || !Object.hasOwn(sets, chosen))
    return { reason: "set missing" };
  const file = ThemeTokenFile(sets[chosen]);
  if (file instanceof type.errors)
    return { reason: "invalid file", summary: file.summary };
  return { id: chosen, look: lookOf(file) };
}

/** The ids of a project's saved token sets, each with its file's description when it has one. */
export function listTokenSets(
  sets: unknown,
): { id: string; description?: string }[] | undefined {
  const saved = TokenSets(sets);
  if (saved instanceof type.errors) return undefined;
  const listed: { id: string; description?: string }[] = [];
  for (const [id, file] of Object.entries(saved)) {
    const description = file.$description;
    if (typeof description === "string") listed.push({ id, description });
    else listed.push({ id });
  }
  return listed;
}

function declarations(scheme: Scheme) {
  return Object.entries(scheme)
    .map(([name, value]) => `--${name}:${value}!important`)
    .join(";");
}

/** One value for each token as a look: light takes every token, dark all but the light-only. */
export function lookLayer(tokens: Scheme): Look {
  const dark: Record<string, string> = {};
  for (const [name, value] of Object.entries(tokens))
    if (!LIGHT_ONLY.has(name)) dark[name] = value;
  return { light: tokens, dark };
}

/**
 * The stylesheet that sets a look over a design's own. Each scheme is checked again here, so no
 * value can end its rule whoever built the look. Its declarations are important because a theme's
 * system-dark rule outranks any plain selector here, and the light scheme stays out of system dark
 * so a token dark does not set keeps the theme's own dark value.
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
