import { expect, test } from "bun:test";
import { DesignTweaks } from "@corbits-builder/schemas/artifact";
import { customProperties, rules } from "@corbits-builder/schemas/stylesheet";
import {
  fontSheetsOf,
  fromTokenFile,
} from "@corbits-builder/schemas/theme-tokens";
import {
  continueTokenSet,
  seedTokenSet,
  setThemeTokens,
} from "./design-tweaks.ts";
import { CATALOG } from "../plugins/catalog.ts";
import {
  projectValueWrites,
  readProjectValues,
} from "../values/project-values.ts";

const designerFile = (path: string) =>
  Bun.file(new URL(`../../../../plugins/designer/${path}`, import.meta.url));

const WORKBENCH = await designerFile(
  "themes/workbench/designs/styles.css",
).text();
const quiet = await designerFile("tokens/quiet.tokens.json").json();
const pastel = await designerFile("tokens/pastel.tokens.json").json();
const TOKENS = CATALOG.design?.tokens;
if (TOKENS === undefined) throw new Error("the designer names no token values");
const DARK_PRIMARY = "#336699";
const SETS = {
  quiet: {
    $description: quiet.$description,
    color: { $type: "color", light: quiet.color.light },
    font: quiet.font,
    radius: quiet.radius,
  },
  pastel: {
    ...pastel,
    color: {
      ...pastel.color,
      dark: {
        ...pastel.color.dark,
        primary: {
          $value: { colorSpace: "srgb", components: [0.2, 0.4, 0.6] },
        },
      },
    },
  },
};
const lightOf = (use: keyof typeof SETS) => fromTokenFile(SETS[use]).light;

const storedTokens = (sets: unknown, use: unknown) => ({
  [TOKENS.sets]: sets,
  [TOKENS.use]: use,
});
const darkRule = (css: string) =>
  rules(css).find(({ prelude }) => prelude.trim() === ".dark")?.declarations;

test("a saved primary reaches every dark rule of a shipped theme", async () => {
  const css = await Bun.file(
    new URL(
      "../../../../plugins/designer/themes/modern-sleek/designs/styles.css",
      import.meta.url,
    ),
  ).text();
  const out = setThemeTokens(css, { primary: "#ff0000" });
  const systemDark = out.slice(
    out.indexOf("@media (prefers-color-scheme: dark)"),
  );
  const block = systemDark.slice(0, systemDark.indexOf("}"));
  expect(block).toContain("--primary: #ff0000");
});

test("a commented declaration is left alone", () => {
  expect(
    setThemeTokens(":root { /* --primary: red; */ --primary: blue; }", {
      primary: "#f00",
    }),
  ).toBe(":root { /* --primary: red; */ --primary: #f00; }");
});

test("a chosen secondary font is saved as font-mono, ahead of the stylesheet's fallbacks", async () => {
  const styles = await Bun.file(
    new URL(
      "../../../../plugins/designer/starter/.builder/designs/styles.css",
      import.meta.url,
    ),
  ).text();
  const written = projectValueWrites(
    { "look.font-secondary": "JetBrains Mono" },
    { styles, stored: {}, materials: [] },
    CATALOG.values,
  );
  const { tokens } = DesignTweaks.assert({ tokens: written.tokens });
  const saved = setThemeTokens(styles, tokens);
  expect(saved).toContain(
    '--font-mono: "JetBrains Mono", "Fira Code", Monaco, Consolas, monospace;',
  );
  expect(
    readProjectValues(
      ["look.font-secondary"],
      { styles: saved, stored: {}, materials: [] },
      CATALOG.values,
    ),
  ).toEqual({ "look.font-secondary": "JetBrains Mono" });
});

test.each<[keyof typeof SETS, string | undefined]>([
  ["quiet", undefined],
  ["pastel", DARK_PRIMARY],
])(
  "a fresh design seeded with the set %s carries its tokens in :root and no color of the theme's, and its dark primary in .dark when it has one",
  (use, darkPrimary) => {
    const seeded = seedTokenSet(WORKBENCH, storedTokens(SETS, use), TOKENS);
    const root = customProperties(seeded, ":root");
    const light = lightOf(use);
    expect([root?.get("primary"), root?.get("nav")]).toEqual([
      light.primary,
      light.nav,
    ]);
    const themeColors = [...(root ?? [])].filter(
      ([name, value]) => value.startsWith("#") && !Object.hasOwn(light, name),
    );
    expect(themeColors).toEqual([]);
    if (darkPrimary === undefined)
      expect(darkRule(seeded)).toEqual(darkRule(WORKBENCH));
    else
      expect(customProperties(seeded, ".dark")?.get("primary")).toBe(
        darkPrimary,
      );
  },
);

test("a seeded design imports its set's fonts first, in place of an earlier set's", () => {
  const quietSeed = seedTokenSet(
    WORKBENCH,
    storedTokens(SETS, "quiet"),
    TOKENS,
  );
  const reseeded = seedTokenSet(
    quietSeed,
    storedTokens(SETS, "pastel"),
    TOKENS,
  );
  const imports = [...(reseeded.match(/@import url\("([^"]*)"\);/g) ?? [])];
  const pastelLook = fromTokenFile(SETS.pastel);
  expect(imports).toEqual(
    fontSheetsOf([pastelLook.light, pastelLook.dark]).map(
      (sheet) => `@import url("${sheet}");`,
    ),
  );
  expect(reseeded.indexOf("@import")).toBe(0);
});

test("re-seeding replaces CRLF font imports cleanly", () => {
  const quietSeed = seedTokenSet(
    WORKBENCH,
    storedTokens(SETS, "quiet"),
    TOKENS,
  ).replace(/\n/g, "\r\n");
  const reseeded = seedTokenSet(
    quietSeed,
    storedTokens(SETS, "pastel"),
    TOKENS,
  );
  const pastelLook = fromTokenFile(SETS.pastel);
  expect([...(reseeded.match(/@import url\("([^"]*)"\);/g) ?? [])]).toEqual(
    fontSheetsOf([pastelLook.light, pastelLook.dark]).map(
      (sheet) => `@import url("${sheet}");`,
    ),
  );
});

test("a fresh design with a set in use that is not saved starts from its theme as it is", () => {
  expect(seedTokenSet(WORKBENCH, storedTokens(SETS, "glass"), TOKENS)).toBe(
    WORKBENCH,
  );
});

test("a styled value reads the primary a fresh design was seeded with", () => {
  const seeded = seedTokenSet(WORKBENCH, storedTokens(SETS, "pastel"), TOKENS);
  expect(
    readProjectValues(
      ["look.color-primary"],
      { styles: seeded, stored: {}, materials: [] },
      CATALOG.values,
    ),
  ).toEqual({ "look.color-primary": lightOf("pastel").primary });
});

test("continueTokenSet updates styles when only primary changes in the token set", () => {
  const seeded = seedTokenSet(WORKBENCH, storedTokens(SETS, "pastel"), TOKENS);
  const updatedSets = {
    ...SETS,
    pastel: {
      ...SETS.pastel,
      color: {
        ...SETS.pastel.color,
        light: {
          ...SETS.pastel.color.light,
          primary: {
            $value: { colorSpace: "srgb", components: [1, 0, 0] },
          },
        },
      },
    },
  };
  const next = continueTokenSet(
    seeded,
    storedTokens(updatedSets, "pastel"),
    TOKENS,
  );
  expect(customProperties(next, ":root")?.get("primary")).toBe("#ff0000");
  expect(next.match(/\/\* builder-tokens: [a-f0-9]+ \*\//g)?.length).toBe(1);
});

test("continueTokenSet preserves designer edits and tweaks when the token set is unchanged", () => {
  const seeded = seedTokenSet(WORKBENCH, storedTokens(SETS, "pastel"), TOKENS);
  const edited = `${setThemeTokens(seeded, { primary: "#123456" })}\n.card { padding: 2rem; }\n`;
  const reorderedPastel = Object.fromEntries(
    Object.entries({
      ...SETS.pastel,
      color: {
        ...SETS.pastel.color,
        light: Object.fromEntries(
          Object.entries(SETS.pastel.color.light).reverse(),
        ),
      },
    }).reverse(),
  );
  const next = continueTokenSet(
    edited,
    storedTokens({ ...SETS, pastel: reorderedPastel }, "pastel"),
    TOKENS,
  );
  expect(next).toBe(edited);
});

test("continueTokenSet adds font imports to a pre-seeded stylesheet without losing edits", () => {
  const seeded = seedTokenSet(WORKBENCH, storedTokens(SETS, "pastel"), TOKENS);
  const preSeeded = `${seeded.replace(/^(?:@import url\("[^"]*"\);\r?\n)+/, "")}\n.card { padding: 2rem; }\n`;
  const next = continueTokenSet(
    preSeeded,
    storedTokens(SETS, "pastel"),
    TOKENS,
  );
  const pastelLook = fromTokenFile(SETS.pastel);
  const expectedImports = fontSheetsOf([pastelLook.light, pastelLook.dark])
    .map((sheet) => `@import url("${sheet}");`)
    .join("\n");
  expect(next.startsWith(`${expectedImports}\n`)).toBe(true);
  expect(next).toContain(".card { padding: 2rem; }");
  expect(continueTokenSet(next, storedTokens(SETS, "pastel"), TOKENS)).toBe(
    next,
  );
});
