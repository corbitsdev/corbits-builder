import { expect, test } from "bun:test";
import { resolve } from "node:path";
import {
  fontSheetsOf,
  fromTokenFile,
  overrideCss,
  readTokenSet,
  type DesignNotes,
  type Look,
} from "./theme-tokens.ts";

// #b4613f and #5cb573 as sRGB components.
const TERRACOTTA = [0.70588, 0.38039, 0.24706];
const SAGE = [0.36078, 0.7098, 0.45098];

const srgb = (components: number[], more: object = {}) => ({
  colorSpace: "srgb",
  components,
  ...more,
});
const px = (value: number) => ({ value, unit: "px" });
const color = (components: number[], more: object = {}) => ({
  $value: srgb(components, more),
});
const colors = (light: object, dark?: object) => ({
  color: { $type: "color", light, ...(dark && { dark }) },
});
const radius = (md: number) => ({
  radius: { $type: "dimension", md: { $value: px(md) } },
});
const fonts = (body: unknown) => ({
  font: { family: { $type: "fontFamily", body: { $value: body } } },
});
const file = (...groups: object[]) =>
  Object.assign({ $description: "A test theme" }, ...groups);
const look = (light: Look["light"], dark: Look["dark"] = {}): Look => ({
  light,
  dark,
});
const SAGE_FILE = file(colors({ primary: color(SAGE) }));
const SETS = {
  sage: SAGE_FILE,
  terracotta: file(colors({ primary: color(TERRACOTTA) })),
};
const SHADOW = {
  color: srgb([0, 0, 0], { alpha: 0.5 }),
  offsetX: px(0),
  offsetY: px(-1),
  blur: px(2),
  spread: px(0),
};
const DESIGNS = resolve(
  import.meta.dir,
  "../../../plugins/designer/assets/tokens",
);
const DESIGN_FILES = [
  ...new Bun.Glob("*.tokens.json").scanSync({ cwd: DESIGNS }),
].sort();

function leavesOf(node: object, path: string[] = []): string[][] {
  if ("$value" in node) return [path];
  return Object.entries(node)
    .filter(([key]) => !key.startsWith("$"))
    .flatMap(([key, child]) => leavesOf(child, [...path, key]));
}

test("fromTokenFile reads schemes, shared tokens, typography, shadows, motion, and references", () => {
  expect(
    fromTokenFile(
      file(
        colors(
          { primary: color(TERRACOTTA, { hex: "#B4613F" }) },
          { primary: color(SAGE, { alpha: 0.16 }) },
        ),
        fonts(["Source Serif 4", "Georgia", "serif"]),
      ),
    ),
  ).toEqual(
    look(
      { primary: "#b4613f", "font-sans": '"Source Serif 4", Georgia, serif' },
      { primary: "#5cb57329", "font-sans": '"Source Serif 4", Georgia, serif' },
    ),
  );

  expect(
    fromTokenFile(file(colors({ primary: color(SAGE) }), radius(8))),
  ).toEqual(look({ primary: "#5cb573", radius: "8px" }));

  expect(
    fromTokenFile(
      file({
        font: {
          weight: { $type: "fontWeight", heading: { $value: 650 } },
          lineHeight: { $type: "number", body: { $value: 1.5 } },
        },
        shadow: {
          $type: "shadow",
          light: { card: { $value: [SHADOW, { ...SHADOW, inset: true }] } },
        },
        space: { $type: "dimension", "4": { $value: px(16) } },
        motion: {
          duration: {
            $type: "duration",
            micro: { $value: { value: 150, unit: "ms" } },
          },
          easing: { $type: "cubicBezier", out: { $value: [0.23, 1, 0.32, 1] } },
        },
      }),
    ),
  ).toEqual(
    look({
      "font-weight-heading": "650",
      "line-height-body": "1.5",
      "shadow-card":
        "0px -1px 2px 0px #00000080, inset 0px -1px 2px 0px #00000080",
      "space-4": "16px",
      "duration-micro": "150ms",
      "ease-out": "cubic-bezier(0.23, 1, 0.32, 1)",
    }),
  );

  expect(
    fromTokenFile(
      file(
        colors({ card: color(SAGE), nav: { $value: "{color.light.card}" } }),
        {
          material: {
            light: {
              rim: {
                $type: "border",
                $value: {
                  color: "{color.light.card}",
                  width: px(1),
                  style: "solid",
                },
              },
            },
          },
        },
      ),
    ),
  ).toEqual(
    look({
      card: "#5cb573",
      nav: "#5cb573",
      "material-rim": "1px solid #5cb573",
    }),
  );
});

test.each(DESIGN_FILES)(
  "every token of %s sets a custom property in its schemes",
  async (name) => {
    const design: object = await Bun.file(`${DESIGNS}/${name}`).json();
    const leaves = leavesOf(design);
    const inScheme = (scheme: string) =>
      leaves.filter(
        ([, step]) =>
          step === scheme || !["light", "dark"].includes(step ?? ""),
      ).length;
    const read = fromTokenFile(design);
    expect({
      light: Object.keys(read.light).length,
      dark: Object.keys(read.dark).length,
    }).toEqual({ light: inScheme("light"), dark: inScheme("dark") });
  },
);

test("readTokenSet reads notes, selects active set, and reports failure reasons", () => {
  const notes: DesignNotes = {
    home: "dark",
    layout: {
      navigation: "Status strip",
      color: "Lime",
      surfaces: "Flat rows",
      density: "Compact",
    },
  };
  const designed = file(colors({ primary: color(SAGE) }), {
    $extensions: { "dev.corbits.builder": notes },
  });
  expect(readTokenSet({ sets: { console: designed }, use: "console" })).toEqual(
    { look: look({ primary: "#5cb573" }), notes },
  );
  expect(readTokenSet({ sets: SETS, use: "terracotta" })).toEqual({
    look: look({ primary: "#b4613f" }),
  });
  expect(readTokenSet({ sets: null, use: "sage" })).toEqual({
    reason: "no sets",
  });
  expect(readTokenSet({ sets: SETS, use: undefined })).toEqual({
    reason: "no set in use",
  });
  expect(readTokenSet({ sets: SAGE_FILE, use: "sage" })).toEqual({
    reason: "not a map",
    summary: expect.any(String),
  });
  expect(readTokenSet({ sets: SETS, use: "glass" })).toEqual({
    reason: "set missing",
  });
  expect(
    readTokenSet({
      sets: { sage: { light: { primary: "#5cb573" } } },
      use: "sage",
    }),
  ).toEqual({ reason: "invalid file", summary: expect.any(String) });
});

test("overrideCss writes light and dark tokens into :root:not(.dark) and .dark without media rules", () => {
  const sheet = overrideCss(look({ nav: "#111111" }, { nav: "#222222" }));
  expect(sheet).toBe(
    ":root:not(.dark){--nav:#111111!important}.dark{--nav:#222222!important}",
  );
  expect(sheet).not.toContain("prefers-color-scheme");
  expect(overrideCss(look({ background: "#ffffff" }))).toBe(
    ":root:not(.dark){--background:#ffffff!important}",
  );
  expect(overrideCss(look({}, { nav: "#222222" }))).toBe(
    ".dark{--nav:#222222!important}",
  );
});

test("refuses unsafe or malformed token files and looks", () => {
  const bad: readonly (() => unknown)[] = [
    () => fromTokenFile(file(fonts("red;}body{"))),
    () => fromTokenFile(file(radius(1000))),
    () => fromTokenFile(file({ brand: colors({}).color })),
    () =>
      fromTokenFile(file({ color: { $type: "color", primary: color(SAGE) } })),
    () => fromTokenFile(file({ radius: { $type: "color", md: color(SAGE) } })),
    () =>
      fromTokenFile(file(colors({ nav: { $value: "{color.light.card}" } }))),
    () =>
      fromTokenFile(
        file(
          colors({
            nav: { $value: "{color.light.card}" },
            card: { $value: "{color.light.nav}" },
          }),
        ),
      ),
    () =>
      fromTokenFile(file(colors({ primary: color(SAGE, { hex: "#5cb574" }) }))),
    () => overrideCss(look({ primary: "red;}body{" })),
    () => overrideCss(look({ tile: "4px" })),
  ];
  for (const run of bad) expect(run).toThrow();
});

test("fontSheetsOf emits one stylesheet per lead face at its used weights and skips generic and Apple faces", () => {
  const editorial = {
    "font-display": '"Instrument Serif", Georgia, serif',
    "font-sans": "Inter, sans-serif",
    "font-weight-heading": "400",
    "font-weight-emphasis": "600",
  };
  const consoleFonts = {
    "font-display": '"JetBrains Mono", ui-monospace, monospace',
    "font-sans": '"JetBrains Mono", ui-monospace, monospace',
    "font-weight-heading": "700",
  };
  const glass = {
    "font-display": '"SF Pro Display", -apple-system, Inter, sans-serif',
    "font-sans": '"SF Pro Text", -apple-system, Inter, sans-serif',
  };
  const genericOnly = {
    "font-display": "system-ui, sans-serif",
    "font-sans": "ui-sans-serif, sans-serif",
  };
  expect(fontSheetsOf([editorial, consoleFonts, glass, genericOnly])).toEqual([
    "https://fonts.googleapis.com/css2?family=Instrument+Serif:wght@400&display=swap",
    "https://fonts.googleapis.com/css2?family=Inter:wght@400;600&display=swap",
    "https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700&display=swap",
  ]);
  expect(fontSheetsOf([glass, genericOnly])).toEqual([]);
});
