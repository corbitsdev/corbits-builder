import { cp, mkdir, mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { expect, test } from "bun:test";
import {
  loadCatalog,
  manifestFiles,
} from "@corbits-builder/plugin-host/catalog";
import {
  readPluginFolder,
  type Found,
} from "@corbits-builder/plugin-host/folder";
import { discoverFor } from "@corbits-builder/plugin-host/coordinator";
import { resolveSettings } from "@corbits-builder/plugin-host/settings";
import type { DiscoverContext } from "@corbits-builder/schemas/plan";
import { type, type Type } from "arktype";
import { CATALOG, HOST, PLUGINS_FOLDER } from "./catalog.ts";

const ADA = { id: "r1", name: "Ada", persona: "Editor" };
const PANEL_SETTINGS = "./src/settings.ts";

const folders = await readPluginFolder(PLUGINS_FOLDER);
const [panel] = (
  await readPluginFolder(join(import.meta.dir, "fixtures"))
).filter(({ folder }) => folder === "panel");
if (panel === undefined) throw new Error("the panel fixture is missing");
// Every project value the installed plugins and the panel declare, none of them set.
const UNSET: Record<string, null> = { "panel.note": null };
for (const name of CATALOG.values.keys()) UNSET[name] = null;

// A toggle setting, made with the schema and default given.
const toggle = (schema: Type, value: unknown) => ({
  label: "Strict",
  description: "Hold the work to every point.",
  schema,
  default: value,
  control: { kind: "toggle" },
});

// The panel fixture, whose settings module default-exports the given declaration in place of its own.
const panelWith = (settings: unknown): Found => ({
  folder: panel.folder,
  manifest: panel.manifest,
  has: panel.has,
  text: panel.text,
  files: panel.files,
  module: async (path) => {
    if (path === PANEL_SETTINGS) return settings;
    return panel.module(path);
  },
});

const context = (plugins: DiscoverContext["plugins"]): DiscoverContext => ({
  facts: [],
  personFacts: [],
  asksApprovals: false,
  checks: [],
  following: [],
  steps: [],
  values: UNSET,
  plugins,
});

// An installed plugin folder with its builder block replaced.
function withBuilder(folder: string, builder: unknown) {
  const found = folders.find((each) => each.folder === folder);
  if (!found) throw new Error(`plugins/${folder} is not installed`);
  return {
    folder,
    manifest: { name: `@corbits-builder/${folder}`, version: "0.1.0", builder },
    has: found.has,
    module: found.module,
    text: found.text,
    files: found.files,
  };
}

// The designer with one screen action, pick-colours, in the given groups and with the given entry.
const colours = (groups: unknown, entry: object) =>
  withBuilder("designer", {
    handle: "designer",
    runs: "specialist",
    groups,
    when: "The person wants other colors.",
    unless: "They want a new look.",
    facts: {
      "filed:design_option": "a design option is filed",
      design_chosen: "the person chose a design from the design options",
    },
    actions: {
      "pick-colours": entry,
    },
  });

test("a plugin whose builder block has no groups stops the hub, naming its folder and the field", async () => {
  const loading = loadCatalog([colours("look", {})], HOST);
  await expect(loading).rejects.toThrow("plugins/designer/package.json");
  await expect(loading).rejects.toThrow("groups");
});

test("an agent tools module without a proper default export stops the hub, naming the plugin and the file", async () => {
  const { builder } = await Bun.file(
    join(PLUGINS_FOLDER, "presenter", "package.json"),
  ).json();
  const found = withBuilder("presenter", builder);
  const module = found.module;
  for (const exported of [undefined, {}]) {
    found.module = async (path) => {
      if (path === "./src/tools.ts") return exported;
      return module(path);
    };
    await expect(
      loadCatalog(
        [...folders.filter(({ folder }) => folder !== "presenter"), found],
        HOST,
      ),
    ).rejects.toThrow(
      "presenter's agent presenter tools module ./src/tools.ts has no defineTools factory as its default export",
    );
  }
});

test("an agent inputs module without a function as its default export stops the hub, naming the plugin and the file", async () => {
  const { builder } = await Bun.file(
    join(PLUGINS_FOLDER, "designer", "package.json"),
  ).json();
  const found = withBuilder("designer", builder);
  const module = found.module;
  found.module = async (path) => {
    if (path === builder.agents.designer.inputs) return {};
    return module(path);
  };
  const loading = loadCatalog(
    [...folders.filter(({ folder }) => folder !== "designer"), found],
    HOST,
  );
  await expect(loading).rejects.toThrow("designer's agent designer");
  await expect(loading).rejects.toThrow(builder.agents.designer.inputs);
});

test("an agent inputs module outside its plugin, by a path that climbs out or a symlink that leads out, stops the hub before it is imported and is not bundled as present", async () => {
  // Inside the hub, so the copied plugin still resolves its imports.
  const scratch = join(import.meta.dir, "../../.tmp");
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "escaping-inputs-"));
  try {
    const plugin = join(root, "plugins", "tester");
    await cp(join(import.meta.dir, "fixtures", "tester"), plugin, {
      recursive: true,
    });
    await writeFile(
      join(plugin, "src", "workspace.ts"),
      'export default { kind: "design", commands: {}, commandModules: {} };\n',
    );
    await writeFile(
      join(root, "outside.ts"),
      "globalThis.importedOutsideInputs = true;\nexport default async () => ({});\n",
    );
    await symlink(join(root, "outside.ts"), join(plugin, "src", "escape.ts"));
    const manifest = await Bun.file(join(plugin, "package.json")).json();
    for (const inputs of ["../../outside.ts", "./src/escape.ts"]) {
      manifest.builder.agents.tester = {
        prompt: "./prompt.md",
        workspace: "./src/workspace.ts",
        inputs,
      };
      await writeFile(join(plugin, "package.json"), JSON.stringify(manifest));
      const copied = await readPluginFolder(join(root, "plugins"));
      await expect(loadCatalog([...folders, ...copied], HOST)).rejects.toThrow(
        `tester's agent tester has no inputs module inside plugins/tester at ${inputs}`,
      );
      for (const found of copied) {
        const { present, modules } = await manifestFiles(found);
        expect(present).not.toContain(inputs);
        expect(modules).not.toContain(inputs);
      }
    }
    expect("importedOutsideInputs" in globalThis).toBe(false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a plugin's inputs module inside its folder is among the files a bundle has", async () => {
  const designer = folders.find(({ folder }) => folder === "designer");
  if (designer === undefined) throw new Error("plugins/designer is missing");
  const { present, modules } = await manifestFiles(designer);
  expect(present).toContain("./src/styles-map.ts");
  expect(modules).toContain("./src/styles-map.ts");
});

test("an action that still says what kind it is stops the hub, naming the field to remove", async () => {
  await expect(
    loadCatalog(
      [
        ...folders.filter(({ folder }) => folder !== "designer"),
        colours(["look"], { runs: "screen" }),
      ],
      HOST,
    ),
  ).rejects.toThrow("designer pick-colours is a screen");
});

test("a screen that reads a project value the hub does not have stops the hub", async () => {
  await expect(
    loadCatalog(
      [
        ...folders.filter(({ folder }) => folder !== "designer"),
        colours(["look"], {
          reads: ["brand.guidelines", "look.colour-primary"],
        }),
      ],
      HOST,
    ),
  ).rejects.toThrow("look.colour-primary");
});

test("a credential sent to a plain http origin, in a header that is no header name, or with its form on no screen of its plugin stops the hub", async () => {
  const { builder } = await Bun.file(
    join(PLUGINS_FOLDER, "designer", "package.json"),
  ).json();
  const declaring = (origin: string, header: string, screen: string) => {
    builder.credentials = {
      "example-api": {
        about: "The Example API key",
        origin,
        sends: { header, prefix: "Key" },
        screen,
      },
    };
    return loadCatalog(
      [
        ...folders.filter(({ folder }) => folder !== "designer"),
        withBuilder("designer", builder),
      ],
      HOST,
    );
  };
  await expect(
    declaring("http://api.example.com", "x-api-key", "pick-colours"),
  ).rejects.toThrow("origin must be an https origin");
  await expect(
    declaring("https://api.example.com", "x api key", "pick-colours"),
  ).rejects.toThrow("header must be an HTTP header name");
  await expect(
    declaring("https://api.example.com", "x-api-key", "mockup"),
  ).rejects.toThrow(
    "designer's credential example-api shows its form on mockup, which is not a screen of designer",
  );
});

// The designer and the writer, each declaring example-api sent to its origin, its form on a screen
// of its own.
async function sharingCredential(designerOrigin: string, writerOrigin: string) {
  const declaring = async (folder: string, origin: string, screen: string) => {
    const { builder } = await Bun.file(
      join(PLUGINS_FOLDER, folder, "package.json"),
    ).json();
    builder.credentials = {
      "example-api": {
        about: "The Example API key",
        origin,
        sends: "bearer",
        screen,
      },
    };
    return withBuilder(folder, builder);
  };
  return loadCatalog(
    [
      ...folders.filter(
        ({ folder }) => folder !== "designer" && folder !== "writer",
      ),
      await declaring("designer", designerOrigin, "pick-colours"),
      await declaring("writer", writerOrigin, "approve"),
    ],
    HOST,
  );
}

test("two plugins that declare one credential sent to different origins stop the hub, naming both", async () => {
  await expect(
    sharingCredential("https://api.example.com", "https://other.example.com"),
  ).rejects.toThrow(
    "@corbits-builder/writer and @corbits-builder/designer both declare the credential example-api, sent to a different origin or a different way",
  );
});

test("two plugins that declare one credential alike share it as one key, used by both", async () => {
  const catalog = await sharingCredential(
    "https://api.example.com",
    "https://api.example.com",
  );
  expect(
    catalog.credentials.find(({ name }) => name === "example-api")?.plugins,
  ).toHaveLength(2);
});

test("a workflow action that requires a fact Builder cannot work out, or templates a field it does not take, stops the hub", async () => {
  const specialist = (requires: string[][]) =>
    loadCatalog(
      [
        ...folders,
        withBuilder("coder", {
          handle: "polisher",
          runs: "specialist",
          groups: ["build"],
          when: "The person wants the app polished.",
          unless: "They want a change of their own.",
          actions: {
            change: {
              start: {
                workflow: "coder",
                correlation: "polisher",
                app: "existing",
              },
              requires,
              returns: [],
            },
          },
        }),
      ],
      HOST,
    );
  await expect(specialist([["app_polished"]])).rejects.toThrow(
    "polisher change names app_polished",
  );
  await expect(specialist([["filed:{kind}"]])).rejects.toThrow("filed:{kind}");
  expect(
    (await specialist([["app_exists"]])).installed("polisher")?.guidance,
  ).toContain("polisher change");
});

test("a ready-made plan that names an action that is not installed stops the hub", async () => {
  await expect(
    loadCatalog(
      [
        ...folders.filter(({ folder }) => folder !== "build-web-app"),
        withBuilder("build-web-app", {
          handle: "write-a-novel",
          runs: "plan",
          groups: ["writing"],
          when: "The person wants a novel.",
          unless: "They want an app.",
          guidance: "./SKILL.md",
          steps: [{ plugin: "writer", action: "write-chapter", requires: [] }],
          ends: "app_exists",
        }),
      ],
      HOST,
    ),
  ).rejects.toThrow("writer write-chapter");
});

// The ending goes into the designer's report, which the page shows the person as it is.
test("a designer's finished report names its screens in plain words, with no tool call", () => {
  const designer = CATALOG.packages.get("designer");
  if (designer === undefined || !("agent" in designer))
    throw new Error("the designer declares no agent designer");
  const ending = designer.agent.presents;
  expect(ending).toContain("The choose screen, when:");
  expect(ending).toContain("The review screen, when:");
  expect(ending).not.toMatch(/execute|[{}()]/);
});

test("a workflow package whose entry a symlink leads outside its plugin stops the hub, naming the plugin and the entry", async () => {
  // Inside the hub, so the copied plugin still resolves its imports.
  const scratch = join(import.meta.dir, "../../.tmp");
  await mkdir(scratch, { recursive: true });
  const root = await mkdtemp(join(scratch, "escaping-entry-"));
  try {
    const plugin = join(root, "plugins", "tester");
    await cp(join(import.meta.dir, "fixtures", "tester"), plugin, {
      recursive: true,
    });
    await writeFile(join(root, "outside.ts"), "export default {};\n");
    await symlink(join(root, "outside.ts"), join(plugin, "src", "escape.ts"));
    const manifest = await Bun.file(join(plugin, "package.json")).json();
    manifest.builder.packages = { probe: { entry: "./src/escape.ts" } };
    await writeFile(join(plugin, "package.json"), JSON.stringify(manifest));
    const loading = loadCatalog(
      [...folders, ...(await readPluginFolder(join(root, "plugins")))],
      HOST,
    );
    await expect(loading).rejects.toThrow(
      "@corbits-builder/tester's workflow package probe has no entry inside plugins/tester at ./src/escape.ts",
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test("a design plugin that declares no starter and no themes loads with an empty theme list", async () => {
  const { builder } = await Bun.file(
    join(PLUGINS_FOLDER, "designer", "package.json"),
  ).json();
  const catalog = await loadCatalog(
    [
      ...folders.filter(({ folder }) => folder !== "designer"),
      withBuilder("designer", {
        ...builder,
        design: {
          looks: [{ id: "plain", label: "Plain", direction: "Plain type." }],
        },
      }),
    ],
    HOST,
  );
  expect(catalog.design?.themes.size).toBe(0);
  expect(catalog.design?.themeOf("Plain")).toBeUndefined();
});

// The installed designer with its design's tokens entry left out, or replaced by the one given.
async function designerWithTokens(tokens?: object) {
  const { builder } = await Bun.file(
    join(PLUGINS_FOLDER, "designer", "package.json"),
  ).json();
  const { tokens: _, ...design } = builder.design;
  if (tokens) design.tokens = tokens;
  return loadCatalog(
    [
      ...folders.filter(({ folder }) => folder !== "designer"),
      withBuilder("designer", { ...builder, design }),
    ],
    HOST,
  );
}

test.each([
  ["an undeclared value", "design.missing", "design.theme", "design.missing"],
  [
    "a text value as its sets",
    "design.sample-html",
    "design.theme",
    "design.sample-html",
  ],
  [
    "a json value as its set in use",
    "design.tokens",
    "design.tokens",
    "in design.tokens",
  ],
])(
  "a design whose tokens entry names %s stops the hub, naming that value",
  async (_, sets, use, refused) => {
    await expect(designerWithTokens({ sets, use })).rejects.toThrow(refused);
  },
);

test("a design's tokens entry reaches the hub as declared, and a design without one has none", async () => {
  const tokens = { sets: "design.tokens", use: "design.theme" };
  expect((await designerWithTokens(tokens)).design?.tokens).toEqual(tokens);
  expect((await designerWithTokens()).design?.tokens).toBeUndefined();
});

test("the coordinator reads every look the designer declares, by label and direction", () => {
  const mockup = CATALOG.actions.find(({ name }) => name === "designer mockup");
  if (!mockup) throw new Error("designer mockup is not installed");
  expect(CATALOG.design?.looks.length).toBeGreaterThan(0);
  for (const { label, direction } of CATALOG.design?.looks ?? [])
    expect(mockup.guidance).toContain(`- ${label}: ${direction}`);
});

test("a look's label names its theme, and a label that is none of the looks names none", () => {
  expect(CATALOG.design?.themeOf("Workbench")?.id).toBe("workbench");
  expect(CATALOG.design?.themeOf("Quiet ledger")).toBeUndefined();
});

// A built hub imports a plugin's modules from its bundle, which end-to-end runs from source never read.
test("a plugin's settings module is bundled with it", async () => {
  expect((await manifestFiles(panel)).modules).toContain(PANEL_SETTINGS);
});

test.each([
  [
    "a field named enabled",
    { enabled: toggle(type("boolean"), false) },
    "on and off switch",
  ],
  [
    "a default its schema refuses",
    { strict: toggle(type("boolean"), "yes") },
    "its own schema refuses",
  ],
])(
  "a plugin whose settings declare %s stops the hub, naming its module",
  async (_, fields, problem) => {
    const declared = { title: "Review panel", enabled: true, fields };
    const loading = loadCatalog([...folders, panelWith(declared)], HOST);
    await expect(loading).rejects.toThrow(
      `panel's pluginSettings ${PANEL_SETTINGS}`,
    );
    await expect(loading).rejects.toThrow(problem);
  },
);

test("a search leaves a plugin turned off out", async () => {
  const catalog = await loadCatalog([...folders, panel], HOST);
  const declared = catalog.pluginSettings.get("panel");
  if (declared === undefined) throw new Error("the panel declares no settings");
  const off = resolveSettings(declared, { enabled: false });
  const on = resolveSettings(declared, null);
  const query = { query: "a panel of reviewers to read the work" };
  expect(discoverFor(catalog, context({ panel: off }), query)).not.toContain(
    "panel review",
  );
  expect(discoverFor(catalog, context({ panel: on }), query)).toContain(
    "panel review",
  );
});

test("each resolution of a plugin's settings gets its own copy of a default", async () => {
  const catalog = await loadCatalog([...folders, panel], HOST);
  const declared = catalog.pluginSettings.get("panel");
  if (declared === undefined) throw new Error("the panel declares no settings");
  const first = resolveSettings(declared, null);
  const reviewers = first.values["reviewers"];
  if (!Array.isArray(reviewers)) throw new Error("reviewers is not a list");
  reviewers.push(ADA);
  expect(resolveSettings(declared, null).values["reviewers"]).toEqual([]);
});
