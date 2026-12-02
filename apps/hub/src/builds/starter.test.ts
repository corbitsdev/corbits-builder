import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import type { WorkspaceInputs } from "@corbits-builder/plugin";
import { CATALOG, PLUGINS_FOLDER } from "../plugins/catalog.ts";
import type { AppRepository } from "./app-repository.ts";
import {
  prepareWorkspace,
  spliceDesignScreens,
  syncDesignScreensOnDisk,
  withoutSplicedScreens,
} from "./starter.ts";

const STARTER = CATALOG.design!.starter;
const STARTER_INDEX = STARTER[".builder/designs/index.html"]!;
const STARTER_HOME_SCREEN = STARTER[".builder/designs/screens/home.html"]!;
const SETUP = "bun install --frozen-lockfile";

// The setup a coder's run is told to do in its workspace.
async function setupFor(
  workspace: string,
  repository: Pick<AppRepository, "prepare"> | undefined,
  interrupted: boolean,
  read: Parameters<typeof prepareWorkspace>[2] = async () => undefined,
) {
  return prepareWorkspace(
    CATALOG.role("coder")!,
    workspace,
    read,
    undefined,
    undefined,
    {
      app: {
        repository,
        interrupted,
        signal: new AbortController().signal,
        stack: { setup: SETUP, setupFailed: "-" },
        serves: false,
        kit: "",
      },
    },
  );
}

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

  test("ignores empty screen files and skips unmodified STARTER_HOME_SCREEN when custom screens exist", () => {
    const onlyStarterHome = spliceDesignScreens(STARTER_INDEX, {
      "home.html": STARTER_HOME_SCREEN,
      "empty.html": "",
      "whitespace.html": "  \n\t  ",
    });
    expect(onlyStarterHome).toContain('data-screen="home"');
    expect(onlyStarterHome).toContain("Hello, world");
    expect(onlyStarterHome).not.toContain("empty");
    expect(onlyStarterHome).not.toContain("whitespace");

    const withCustomScreens = spliceDesignScreens(onlyStarterHome, {
      "home.html": STARTER_HOME_SCREEN,
      "place.html": '<section data-screen="place"><h1>Places</h1></section>',
      "search.html": '<section data-screen="search"><h1>Search</h1></section>',
      "blank.html": "   ",
    });
    expect(withCustomScreens).not.toContain("Hello, world");
    expect(withCustomScreens).not.toContain('data-screen="home"');
    expect(withCustomScreens).toContain('data-screen="place"');
    expect(withCustomScreens).toContain('data-screen="search"');

    const withModifiedHome = spliceDesignScreens(withCustomScreens, {
      "home.html": '<section data-screen="home"><h1>Custom Home</h1></section>',
      "place.html": '<section data-screen="place"><h1>Places</h1></section>',
    });
    expect(withModifiedHome).toContain('data-screen="home"');
    expect(withModifiedHome).toContain("Custom Home");
    expect(withModifiedHome).toContain('data-screen="place"');
  });
});

describe("syncDesignScreensOnDisk", () => {
  test("updates .builder/designs/index.html on disk and removes untouched starter home.html when custom screens are written", async () => {
    const workspace = await mkdtemp(join(tmpdir(), "sb-starter-sync-"));
    const designs = join(workspace, ".builder", "designs");
    try {
      for (const [path, text] of Object.entries(STARTER)) {
        const target = join(workspace, path);
        await mkdir(dirname(target), { recursive: true });
        await writeFile(target, text);
      }

      await syncDesignScreensOnDisk(workspace);
      const initialIndex = await readFile(join(designs, "index.html"), "utf8");
      expect(initialIndex).toContain("<!-- builder:screens:start -->");
      expect(initialIndex).toContain("Hello, world");

      await writeFile(
        join(designs, "screens", "place.html"),
        '<section data-screen="place"><h1>Places</h1></section>',
      );
      await syncDesignScreensOnDisk(workspace);

      const afterFirstCustom = await readFile(
        join(designs, "index.html"),
        "utf8",
      );
      expect(afterFirstCustom).toContain("<!-- builder:screens:start -->");
      expect(afterFirstCustom).toContain('data-screen="place"');
      expect(afterFirstCustom).not.toContain("Hello, world");
      expect(
        await Bun.file(join(designs, "screens", "home.html")).exists(),
      ).toBe(false);

      await writeFile(
        join(designs, "screens", "search.html"),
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

test("setup runs again only once the lockfile is not the one it last installed from, or an install began and never finished", async () => {
  const root = await mkdtemp(join(tmpdir(), "sb-starter-setup-"));
  const workspace = join(root, "workspace");
  const prepare = async () =>
    (await setupFor(workspace, undefined, false)).setup;
  try {
    await mkdir(workspace);
    await writeFile(join(workspace, "package.json"), "{}");
    await writeFile(join(workspace, "bun.lock"), "one");

    const first = await setupFor(workspace, undefined, false);
    expect(first.setup?.command).toBe(SETUP);
    expect((await prepare())?.command).toBe(SETUP);

    await mkdir(join(workspace, "node_modules"));
    await first.installs?.done();
    expect(await prepare()).toBeUndefined();

    await writeFile(join(workspace, "bun.lock"), "two");
    expect((await prepare())?.command).toBe(SETUP);

    await writeFile(join(workspace, "bun.lock"), "one");
    expect(await prepare()).toBeUndefined();

    // An install that began and never finished leaves no record, whatever the lockfile.
    await first.installs?.begin();
    expect((await prepare())?.command).toBe(SETUP);
    await first.installs?.done();
    expect(await prepare()).toBeUndefined();

    await rm(join(workspace, "node_modules"), { recursive: true });
    expect((await prepare())?.command).toBe(SETUP);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("setup runs again once a package.json is not the one it last installed from, though the lockfile is", async () => {
  const root = await mkdtemp(join(tmpdir(), "sb-starter-manifest-"));
  const workspace = join(root, "workspace");
  const prepare = async () =>
    (await setupFor(workspace, undefined, false)).setup;
  try {
    await mkdir(join(workspace, "node_modules"), { recursive: true });
    await mkdir(join(workspace, "client"));
    await writeFile(join(workspace, "package.json"), "{}");
    await writeFile(join(workspace, "client", "package.json"), "{}");
    await writeFile(join(workspace, "bun.lock"), "one");
    await (await setupFor(workspace, undefined, false)).installs?.done();
    expect(await prepare()).toBeUndefined();

    await writeFile(
      join(workspace, "package.json"),
      '{"dependencies":{"left-pad":"1.3.0"}}',
    );
    expect((await prepare())?.command).toBe(SETUP);
    await writeFile(join(workspace, "package.json"), "{}");
    expect(await prepare()).toBeUndefined();

    await writeFile(
      join(workspace, "client", "package.json"),
      '{"dependencies":{"left-pad":"1.3.0"}}',
    );
    expect((await prepare())?.command).toBe(SETUP);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("setup runs again once an interrupted run's files were dropped, though the lockfile is the one it last installed from and the preparation that dropped them failed", async () => {
  const root = await mkdtemp(join(tmpdir(), "sb-starter-restored-"));
  const workspace = join(root, "workspace");
  const prepare = async () =>
    (await setupFor(workspace, undefined, false)).setup;
  try {
    await mkdir(join(workspace, "node_modules"), { recursive: true });
    await writeFile(join(workspace, "package.json"), "{}");
    await writeFile(join(workspace, "bun.lock"), "one");
    await (await setupFor(workspace, undefined, false)).installs?.done();
    expect(await prepare()).toBeUndefined();

    const failed = new Error("the hub did not answer");
    await expect(
      setupFor(workspace, { prepare: async () => true }, true, async () => {
        throw failed;
      }),
    ).rejects.toBe(failed);
    expect((await prepare())?.command).toBe(SETUP);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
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
  const spliced = spliceDesignScreens(STARTER_INDEX, {
    "place.html": '<section data-screen="place"><h1>Places</h1></section>',
  });
  const read = withoutSplicedScreens(spliced);
  expect(read).not.toContain("<h1>Places</h1>");
  expect(read).toContain("read and edit each screen in its own file");
  expect(read).toContain('<main class="app-main">');
  expect(read).toContain("</script>");

  const lines = spliced.split("\n");
  const end = lines.findIndex((line) =>
    line.includes("<!-- builder:screens:end -->"),
  );
  const tail = lines.slice(end - 1).join("\n");
  expect(withoutSplicedScreens(tail)).not.toContain("<h1>Places</h1>");
  expect(withoutSplicedScreens(STARTER_INDEX)).toBe(STARTER_INDEX);
});
