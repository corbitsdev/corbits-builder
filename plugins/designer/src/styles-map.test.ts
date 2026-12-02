import { expect, spyOn, test } from "bun:test";
import * as fs from "node:fs/promises";
import {
  mkdir,
  mkdtemp,
  open,
  rename,
  rm,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { designStarterFiles, designThemes } from "./skills.ts";
import inputs, { stylesMap, stylesOutline } from "./styles-map.ts";

const STYLES = ".builder/designs/styles.css";
const CUSTOM = `@import url("fonts.woff2.css");
:root {
  --background: #fff;
  --radius: calc(0.5rem
    + 2px);
}
/* .ghost { color: red } */
.card,
.card-title:hover { margin: 0.5rem; }
@media (min-width: 640.5px) {
  .card { padding: 1.5rem; }
  .grid > .cell { background: url("paper.png"); }
}
.last { color: black; }


`;

test("the outline gives each class the line of its first rule, the tokens of each scheme the stylesheet has, and its last lines", () => {
  const outline = stylesOutline(CUSTOM);
  expect(outline.classes).toEqual(
    new Map([
      ["card", 8],
      ["card-title", 9],
      ["grid", 12],
      ["cell", 12],
      ["last", 14],
    ]),
  );
  expect(outline.tokens).toEqual(
    new Map([
      [
        ":root",
        new Map([
          ["background", "#fff"],
          ["radius", "calc(0.5rem\n    + 2px)"],
        ]),
      ],
    ]),
  );
  expect(outline.lines).toBe(14);
  expect(outline.anchor.split("\n")).toEqual(CUSTOM.split("\n").slice(8, 14));
});

test("a rule that holds other rules gives its own class its own line, and each rule inside it the line it starts on", () => {
  const css = `.panel {
  color: black;
  .panel-title { margin: 0; }
  &:hover,
  &.active { color: blue; }
}
.after { color: red; }
`;
  expect(stylesOutline(css).classes).toEqual(
    new Map([
      ["panel", 1],
      ["panel-title", 3],
      ["active", 5],
      ["after", 7],
    ]),
  );
});

test("an attribute selector and a quoted string name no class, and an escaped character is part of the class it is in", () => {
  const css = `a[href$='.pdf'],
a[data-kind=.raw] { color: red; }
.hover\\:blue:hover { color: blue; }
`;
  expect(stylesOutline(css).classes).toEqual(new Map([["hover\\:blue", 3]]));
});

test("a class is named as its selector spells it: letters of any script, two hyphens at its start, and a hex escape with the space that ends it", () => {
  const css = `.café { color: brown; }
.--modifier { color: red; }
.\\31 0-cols > .\\000031x { color: blue; }
`;
  expect(stylesOutline(css).classes).toEqual(
    new Map([
      ["café", 1],
      ["--modifier", 2],
      ["\\31 0-cols", 3],
      ["\\000031x", 3],
    ]),
  );
});

test("the map puts a token's value on one line and keeps the whitespace inside its quoted strings", () => {
  const css = `:root {
  --font-sans: "Avenir  Next",
    sans-serif;
}
`;
  expect(stylesMap(css)).toContain('--font-sans: "Avenir  Next", sans-serif;');
});

test("the map keeps the whitespace that ends a hex escape, and the whitespace after it", () => {
  const css = `:root {
  --font-sans: \\41  B;
}
`;
  expect(stylesMap(css)).toContain("--font-sans: \\41  B;");
});

test("the map of the starter and of every theme points at real lines and ends on the stylesheet's own last lines", () => {
  const stylesheets = [
    designStarterFiles()[STYLES],
    ...Object.values(designThemes()).map(
      (files) => files["designs/styles.css"],
    ),
  ];
  expect(stylesheets.length).toBeGreaterThan(1);
  for (const css of stylesheets) {
    if (css === undefined) throw new Error("a stylesheet is missing");
    const { classes, tokens, anchor } = stylesOutline(css);
    const lines = css.split("\n");
    expect(classes.size).toBeGreaterThan(0);
    for (const [name, line] of classes)
      expect(lines[line - 1]).toContain(`.${name}`);
    expect([...tokens.keys()]).toEqual([":root", ".dark"]);
    expect(anchor.split("\n")).toHaveLength(6);
    expect(css.trimEnd().endsWith(anchor)).toBe(true);
    expect(stylesMap(css)).toContain(anchor);
  }
});

test("a workspace gets the map of the stylesheet it holds, and none while it holds no stylesheet", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "sb-styles-map-"));
  try {
    expect(await inputs(workspace)).toEqual({});
    await mkdir(join(workspace, ".builder", "designs"), { recursive: true });
    await writeFile(join(workspace, STYLES), CUSTOM);
    expect(await inputs(workspace)).toEqual({
      "styles-map.md": stylesMap(CUSTOM),
    });
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});

test("a pipe or a folder in the stylesheet's place gives no map, and does not wait for a writer", async () => {
  const root = await mkdtemp(join(tmpdir(), "sb-styles-map-"));
  try {
    const placed = {
      pipe: async (path: string) => {
        const made = Bun.spawnSync(["mkfifo", path]);
        expect(made.exitCode).toBe(0);
      },
      folder: (path: string) => mkdir(path),
    };
    for (const [name, place] of Object.entries(placed)) {
      const workspace = join(root, name);
      await mkdir(join(workspace, ".builder", "designs"), { recursive: true });
      await place(join(workspace, STYLES));
      expect(await inputs(workspace)).toEqual({});
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a stylesheet swapped for another file while it is read gives no map", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "sb-styles-map-"));
  const swap = spyOn(fs, "open").mockImplementationOnce(async (path, flags) => {
    const file = await open(path, flags);
    await rename(join(workspace, STYLES), join(workspace, "moved.css"));
    await writeFile(join(workspace, STYLES), ".swapped { color: red; }");
    return file;
  });
  try {
    await mkdir(join(workspace, ".builder", "designs"), { recursive: true });
    await writeFile(join(workspace, STYLES), CUSTOM);
    expect(await inputs(workspace)).toEqual({});
    expect(swap).toHaveBeenCalled();
  } finally {
    swap.mockRestore();
    await rm(workspace, { recursive: true, force: true });
  }
});

test("a stylesheet that is a symlink, or under a folder that is one, gives no map of the file outside the workspace", async () => {
  const root = await mkdtemp(join(tmpdir(), "sb-styles-map-"));
  try {
    const outside = join(root, "outside");
    await mkdir(outside);
    await writeFile(join(outside, "styles.css"), ".secret { color: red; }");
    const linked = {
      file: (workspace: string) =>
        symlink(join(outside, "styles.css"), join(workspace, STYLES)),
      designs: async (workspace: string) => {
        await rm(join(workspace, ".builder", "designs"), { recursive: true });
        await symlink(outside, join(workspace, ".builder", "designs"));
      },
      builder: async (workspace: string) => {
        await rm(join(workspace, ".builder"), { recursive: true });
        await mkdir(join(root, "elsewhere"));
        await symlink(outside, join(root, "elsewhere", "designs"));
        await symlink(join(root, "elsewhere"), join(workspace, ".builder"));
      },
    };
    for (const [name, link] of Object.entries(linked)) {
      const workspace = join(root, name);
      await mkdir(join(workspace, ".builder", "designs"), { recursive: true });
      await link(workspace);
      expect(await Bun.file(join(workspace, STYLES)).text()).toContain(
        ".secret",
      );
      expect(await inputs(workspace)).toEqual({});
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a regular file where a parent folder belongs gives no map instead of throwing ENOTDIR", async () => {
  const workspace = await mkdtemp(join(tmpdir(), "sb-styles-map-"));
  try {
    await mkdir(join(workspace, ".builder"), { recursive: true });
    await writeFile(join(workspace, ".builder", "designs"), "not a folder");
    expect(await inputs(workspace)).toEqual({});
  } finally {
    await rm(workspace, { recursive: true, force: true });
  }
});
