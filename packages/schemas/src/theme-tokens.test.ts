import { expect, test } from "bun:test";
import { DesignTweaks } from "./artifact.ts";
import {
  fromTokenFile,
  listTokenSets,
  overrideCss,
  readTokenSet,
  type Look,
  type TokenSetRead,
} from "./theme-tokens.ts";

// #b4613f and #5cb573 as sRGB components.
const TERRACOTTA = [0.70588, 0.38039, 0.24706];
const SAGE = [0.36078, 0.7098, 0.45098];

const color = (components: number[], more: object = {}) => ({
  $type: "color",
  $value: { colorSpace: "srgb", components, ...more },
});
const dimension = (value: number) => ({
  $type: "dimension",
  $value: { value, unit: "px" },
});
const font = (value: string | string[]) => ({
  $type: "fontFamily",
  $value: value,
});
const file = (light: object, more: object = {}) => ({
  $description: "A test theme",
  light,
  ...more,
});
const look = (light: Look["light"], dark: Look["dark"] = {}): Look => ({
  light,
  dark,
});
const SAGE_FILE = file({ primary: color(SAGE) });
// Saved first, so reading the first set instead of the one in use reads sage.
const SETS = {
  sage: SAGE_FILE,
  terracotta: file({ primary: color(TERRACOTTA) }),
};

test.each<[string, () => Look, Look]>([
  [
    "a file reads into the CSS values of its light and dark looks",
    () =>
      fromTokenFile(
        file(
          {
            primary: color(TERRACOTTA, { hex: "#B4613F" }),
            radius: {
              $type: "dimension",
              $value: { value: 0.875, unit: "rem" },
            },
            "font-sans": font(["Source Serif 4", "Georgia", "serif"]),
          },
          { dark: { primary: color(SAGE, { alpha: 0.16 }) } },
        ),
      ),
    look(
      {
        primary: "#b4613f",
        radius: "0.875rem",
        "font-sans": '"Source Serif 4", Georgia, serif',
      },
      { primary: "#5cb57329" },
    ),
  ],
  [
    "a file with no dark group leaves dark empty",
    () => fromTokenFile(file({ primary: color(SAGE) })),
    look({ primary: "#5cb573" }),
  ],
])("%s", (_name, run, expected) => {
  expect(run()).toEqual(expected);
});

test.each<
  [string, { sets: unknown; use: unknown }, string | undefined, TokenSetRead]
>([
  [
    "the set in use, not the first one saved",
    { sets: SETS, use: "terracotta" },
    undefined,
    { id: "terracotta", look: look({ primary: "#b4613f" }) },
  ],
  [
    "the set asked for over the one in use",
    { sets: SETS, use: "terracotta" },
    "sage",
    { id: "sage", look: look({ primary: "#5cb573" }) },
  ],
  [
    "no sets saved",
    { sets: null, use: "sage" },
    undefined,
    { reason: "no sets" },
  ],
  [
    "no set in use",
    { sets: SETS, use: undefined },
    undefined,
    { reason: "no set in use" },
  ],
  [
    "sets that are no map of files",
    { sets: SAGE_FILE, use: "sage" },
    undefined,
    { reason: "not a map", summary: expect.any(String) },
  ],
  [
    "a set in use that is not saved",
    { sets: SETS, use: "berry-tart" },
    undefined,
    { reason: "set missing" },
  ],
  [
    "a set in use that is no token file",
    { sets: { sage: { light: { primary: "#5cb573" } } }, use: "sage" },
    undefined,
    { reason: "invalid file", summary: expect.any(String) },
  ],
])("reading %s", (_name, saved, id, expected) => {
  expect(readTokenSet(saved, id)).toEqual(expected);
});

test("listing the saved sets gives each id with its file's description", () => {
  expect(listTokenSets({ sage: SAGE_FILE, bare: {} })).toEqual([
    { id: "sage", description: "A test theme" },
    { id: "bare" },
  ]);
  expect(listTokenSets("sage")).toBeUndefined();
});

test("a token only a theme file sets reaches all four blocks of the stylesheet", () => {
  const sheet = overrideCss(look({ nav: "#111111" }, { nav: "#222222" }));
  expect(sheet.match(/--nav:#111111!important/g)).toHaveLength(2);
  expect(sheet.match(/--nav:#222222!important/g)).toHaveLength(2);
});

test.each<[string, () => unknown]>([
  [
    "a value that ends its rule",
    () => fromTokenFile(file({ "font-sans": font("red;}body{") })),
  ],
  [
    "a dimension of four digits",
    () => fromTokenFile(file({ radius: dimension(1000) })),
  ],
  [
    "a dimension CSS reads in exponent form",
    () => fromTokenFile(file({ radius: dimension(1e21) })),
  ],
  [
    "a dimension of five decimals",
    () => fromTokenFile(file({ radius: dimension(0.12345) })),
  ],
  [
    "a font name with a quote",
    () => fromTokenFile(file({ "font-sans": font('In"ter') })),
  ],
  [
    "a font name with a tab",
    () => fromTokenFile(file({ "font-sans": font("Source\tSerif") })),
  ],
  [
    "a font name outside ASCII",
    () => fromTokenFile(file({ "font-sans": font("Café") })),
  ],
  [
    "a hand-typed look that skips the file",
    () => overrideCss(look({ primary: "red;}body{" })),
  ],
  [
    "a hand-typed look whose token only a theme file sets ends its rule",
    () => overrideCss(look({ nav: "#111111;}body{" })),
  ],
  [
    "a hand-typed look with a name no theme file sets",
    () => overrideCss(look({ shadow: "#111111" })),
  ],
  [
    "a saved tweak of a token only a theme file sets",
    () => DesignTweaks.assert({ tokens: { foreground: "#111111" } }),
  ],
  [
    "a name no look token has",
    () => fromTokenFile(file({ shadow: color(SAGE) })),
  ],
  [
    "a nested group",
    () => fromTokenFile(file({ brand: { primary: color(SAGE) } })),
  ],
  [
    "a $type other than its name's",
    () => fromTokenFile(file({ primary: font("Inter") })),
  ],
  [
    "a hex that disagrees with its components",
    () => fromTokenFile(file({ primary: color(SAGE, { hex: "#5cb574" }) })),
  ],
])("%s is refused", (_name, run) => {
  expect(run).toThrow();
});
