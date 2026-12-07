import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { WorkspaceInputs } from "@corbits-builder/plugin";
import { CATALOG, PLUGINS_FOLDER } from "../plugins/catalog.ts";
import {
  prepareWorkspace,
  spliceDesignScreens,
  syncDesignScreensOnDisk,
  withoutSplicedScreens,
} from "./starter.ts";

const STARTER = CATALOG.design!.starter;
const STARTER_INDEX = STARTER[".builder/designs/index.html"]!;

describe("spliceDesignScreens", () => {
  test("is idempotent across repeated splices and replaces the marked block in place", () => {
    const first = spliceDesignScreens(STARTER_INDEX, {
      "place.html": '<section data-screen="place"><h1>Places v1</h1></section>',
    });
    expect(first).toContain("<!-- builder:screens:start -->");
    expect(first).toContain(
      '<section data-screen="place"><h1>Places v1</h1></section>',
    );
    expect(first).toContain("<!-- builder:screens:end -->");

    const repeated = spliceDesignScreens(first, {
      "place.html": '<section data-screen="place"><h1>Places v1</h1></section>',
    });
    expect(repeated).toBe(first);

    const updated = spliceDesignScreens(first, {
      "place.html": '<section data-screen="place"><h1>Places v2</h1></section>',
      "search.html": '<section data-screen="search"><h1>Search</h1></section>',
    });
    expect(updated).not.toContain("Places v1");
    expect(updated).toContain(
      '<section data-screen="place"><h1>Places v2</h1></section>',
    );
    expect(updated).toContain(
      '<section data-screen="search"><h1>Search</h1></section>',
    );
    expect(updated.match(/<!-- builder:screens:start -->/g)?.length).toBe(1);
    expect(updated.match(/<!-- builder:screens:end -->/g)?.length).toBe(1);

    const cleared = spliceDesignScreens(updated, { "empty.html": "   \n  " });
    expect(cleared).not.toContain("<!-- builder:screens:start -->");
    expect(cleared).toContain("<!-- builder:screens -->");

    const restored = spliceDesignScreens(cleared, {
      "place.html": '<section data-screen="place"><h1>Places v1</h1></section>',
    });
    expect(restored).toBe(first);
  });

  test("ignores empty screen files and splices custom screens", () => {
    const shell =
      '<!doctype html><html><body><main class="app-main"><!-- builder:screens --></main></body></html>';
    const withCustomScreens = spliceDesignScreens(shell, {
      "place.html": '<section data-screen="place"><h1>Places</h1></section>',
      "search.html": '<section data-screen="search"><h1>Search</h1></section>',
      "blank.html": "   ",
      "empty.html": "",
    });
    expect(withCustomScreens).toContain('data-screen="place"');
    expect(withCustomScreens).toContain('data-screen="search"');
    expect(withCustomScreens).not.toContain("empty");
    expect(withCustomScreens).not.toContain("blank");

    const withHome = spliceDesignScreens(withCustomScreens, {
      "home.html": '<section data-screen="home"><h1>Custom Home</h1></section>',
      "place.html": '<section data-screen="place"><h1>Places</h1></section>',
    });
    expect(withHome).toContain('data-screen="home"');
    expect(withHome).toContain("Custom Home");
    expect(withHome).toContain('data-screen="place"');
  });
});

describe("syncDesignScreensOnDisk", () => {
  test("updates .builder/designs/index.html on disk when custom screens are written", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "sb-starter-sync-"));
    const designs = join(workspace, ".builder", "designs");
    const screensDir = join(designs, "screens");
    try {
      await mkdir(screensDir, { recursive: true });
      await writeFile(
        join(designs, "index.html"),
        '<!doctype html><html><body><main class="app-main"><!-- builder:screens --></main></body></html>',
      );

      await writeFile(
        join(screensDir, "place.html"),
        '<section data-screen="place"><h1>Places</h1></section>',
      );
      await syncDesignScreensOnDisk(workspace);

      const afterFirstCustom = await readFile(
        join(designs, "index.html"),
        "utf8",
      );
      expect(afterFirstCustom).toContain("<!-- builder:screens:start -->");
      expect(afterFirstCustom).toContain('data-screen="place"');

      await writeFile(
        join(screensDir, "search.html"),
        '<section data-screen="search"><h1>Search</h1></section>',
      );
      await syncDesignScreensOnDisk(workspace);

      const afterSecondCustom = await readFile(
        join(designs, "index.html"),
        "utf8",
      );
      expect(afterSecondCustom).toContain('data-screen="place"');
      expect(afterSecondCustom).toContain('data-screen="search"');
      expect(
        afterSecondCustom.match(/<!-- builder:screens:start -->/g)?.length,
      ).toBe(1);
    } finally {
      await rm(workspace, { recursive: true, force: true });
    }
  });
});

test("a design workspace gets its plugin's inputs from the stylesheet it holds at each open, for a ready theme and for none", async () => {
  const designer = CATALOG.packages.get("designer");
  if (designer === undefined || !("agent" in designer))
    throw new Error("the designer declares no agent designer");
  if (designer.agent.inputs === null)
    throw new Error("the designer declares no inputs");
  const inputs: WorkspaceInputs = (
    await import(resolve(PLUGINS_FOLDER, designer.agent.inputs))
  ).default;
  const role = CATALOG.role("designer")!;
  const root = await mkdtemp(join(tmpdir(), "sb-starter-inputs-"));
  const lastLines = (css: string) =>
    css.trimEnd().split("\n").slice(-6).join("\n");
  const open = async (
    workspace: string,
    theme: Readonly<Record<string, string>> | undefined,
  ) => {
    await prepareWorkspace(
      role,
      workspace,
      async () => undefined,
      async () => theme,
      async () => undefined,
      { inputs },
    );
    const styles = await readFile(
      join(workspace, ".builder", "designs", "styles.css"),
      "utf8",
    );
    const map = await readFile(
      join(workspace, ".inputs", "styles-map.md"),
      "utf8",
    );
    return { styles, map };
  };
  try {
    const themed = join(root, "themed");
    const custom = join(root, "custom");
    await mkdir(themed);
    await mkdir(custom);
    const ready = await open(themed, CATALOG.design!.themes.get("workbench"));
    expect(ready.styles).not.toBe(STARTER[".builder/designs/styles.css"]!);
    expect(ready.map).toContain(lastLines(ready.styles));
    const none = await open(custom, undefined);
    expect(none.styles).toBe(STARTER[".builder/designs/styles.css"]!);
    expect(none.map).toContain(lastLines(none.styles));

    await writeFile(
      join(custom, ".builder", "designs", "styles.css"),
      `${none.styles}\n.product-row { display: flex; }\n`,
    );
    const reopened = await open(custom, undefined);
    expect(reopened.map).not.toBe(none.map);
    expect(reopened.map).toContain(lastLines(reopened.styles));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a read of the mockup shell leaves out the screens Builder spliced in, whole or in part", () => {
  const shell =
    '<!doctype html><html><body><main class="app-main"><!-- builder:screens --></main><script></script></body></html>';
  const spliced = spliceDesignScreens(shell, {
    "place.html": '<section data-screen="place"><h1>Places</h1></section>',
  });
  const read = withoutSplicedScreens(spliced);
  expect(read).not.toContain("<h1>Places</h1>");
  expect(read).toContain('<main class="app-main">');
  expect(read).toContain("</script>");

  const lines = spliced.split("\n");
  const end = lines.findIndex((line) =>
    line.includes("<!-- builder:screens:end -->"),
  );
  const tail = lines.slice(end - 1).join("\n");
  expect(withoutSplicedScreens(tail)).not.toContain("<h1>Places</h1>");
  expect(withoutSplicedScreens(shell)).toBe(shell);
});
