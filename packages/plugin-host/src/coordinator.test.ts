import { expect, test } from "bun:test";
import type { Catalog } from "./catalog.ts";
import { discoverFor, INPUT_SCHEMAS, type Project } from "./coordinator.ts";
import type { Choice, Plugin, SpecialistPlugin } from "./plugins.ts";
import {
  choiceText,
  DISCOVER_MORE,
  DISCOVER_OWN_PLAN,
  planLine,
} from "./text.ts";

const EMPTY_PROJECT_STATE = {
  facts: new Set<string>(),
  personFacts: new Set<string>(),
  asksApprovals: false,
  checks: [],
  preferences: {},
};

// The path of every property, at any depth, that the model would read without a description.
function undescribed(node: unknown, path: string): string[] {
  if (Array.isArray(node))
    return node.flatMap((each) => undescribed(each, path));
  if (typeof node !== "object" || node === null) return [];
  const nested = [
    ...undescribed("items" in node ? node.items : undefined, path),
    ...undescribed("anyOf" in node ? node.anyOf : undefined, path),
  ];
  if (!("properties" in node)) return nested;
  const { properties } = node;
  if (typeof properties !== "object" || properties === null) return nested;
  return [
    ...nested,
    ...Object.entries(properties).flatMap(([name, property]) => {
      const at = `${path}.${name}`;
      const described =
        typeof property === "object" &&
        property !== null &&
        "description" in property &&
        typeof property.description === "string" &&
        property.description.trim() !== "";
      return [...(described ? [] : [at]), ...undescribed(property, at)];
    }),
  ];
}

function makeStubPlugin(
  handle: string,
  label: string,
  pkg: string,
): SpecialistPlugin {
  return {
    package: pkg,
    label,
    description: `${label} description`,
    guidance: `${label} guidance`,
    tasks: [],
    shown: [],
    builder: {
      handle,
      runs: "specialist",
      groups: ["build"],
      when: "when building something",
      unless: "never",
      triggers: [handle],
      examples: [`use ${handle}`],
      credentials: {},
      values: {},
      roles: [],
      packages: {},
      agents: {},
      actions: {},
    },
    actions: [
      {
        kind: "workflow",
        plugin: handle,
        action: "run",
        name: `${handle} run`,
        when: "when building something",
        unless: undefined,
        description: "Runs the build action",
        guidance: "Run guidance",
        workflow: `${pkg}/run`,
        packs: [],
        presents: null,
        removes: undefined,
        keep: () => ({ ok: true as const, record: {} }),
        validate: (input: unknown) => ({ ok: true as const, input }),
        starter: {
          run: async () => ({ runs: [], notStarted: [] }),
          check: () => undefined,
          reads: [],
        },
        builder: {
          start: { workflow: "run" },
          returns: [],
          writes: [],
        },
      },
    ],
  };
}

function makeStubCatalog(
  plugins: readonly Plugin[],
  choices: readonly Choice[],
) {
  const values = new Map([
    [
      "demo.setting",
      {
        type: "text" as const,
        about: "A sample project setting.",
      },
    ],
  ]);
  const catalog: Pick<
    Catalog,
    "plugins" | "choices" | "values" | "action" | "factText" | "makers"
  > = {
    plugins,
    choices,
    values,
    action: () => undefined,
    factText: (fact) => fact,
    makers: () => [],
  };
  return catalog;
}

function makeStubProject(
  wrap: <T>(result: T) => Promise<T>,
  values: Record<string, unknown> = {},
): Project {
  const project: Pick<Project, "state" | "following" | "plan" | "values"> = {
    state: () => wrap(EMPTY_PROJECT_STATE),
    following: () => wrap([]),
    plan: () => wrap({ steps: [] }),
    values: () => wrap(values),
  };
  return project as Project;
}

test("every field of the coordinator's tools, a plan step's included, is described in the schema the model reads", () => {
  for (const [tool, schema] of Object.entries(INPUT_SCHEMAS))
    expect(undescribed(schema, tool)).toEqual([]);
});

test("choiceText labels shared handles by human label without internal package names", () => {
  const primary = makeStubPlugin(
    "publisher",
    "Cloudflare Pages",
    "@corbits-builder/plugin-cloudflare-pages",
  );
  const alt = makeStubPlugin(
    "publisher",
    "@corbits-builder/plugin-vercel-hosting",
    "@corbits-builder/plugin-vercel-hosting",
  );
  alt.description = "Deploy static sites to Vercel";
  const bare = makeStubPlugin(
    "publisher",
    "@corbits-builder/plugin-bare",
    "@corbits-builder/plugin-bare",
  );
  bare.description = "";
  const text = choiceText({
    handle: "publisher",
    using: primary,
    others: [alt, bare],
    missing: "@corbits-builder/plugin-removed",
  });
  expect(text).toContain("Cloudflare Pages");
  expect(text).toContain("Deploy static sites to Vercel");
  expect(text).toContain("publisher (specialist)");
  expect(text).not.toContain("@corbits-builder/plugin-cloudflare-pages");
  expect(text).not.toContain("@corbits-builder/plugin-vercel-hosting");
  expect(text).not.toContain("@corbits-builder/plugin-bare");
  expect(text).not.toContain("@corbits-builder/plugin-removed");
});

test("discoverFor runs state, following, plan, and values lookups in parallel and lists actions ahead of project values", async () => {
  const plugin = makeStubPlugin(
    "builder",
    "App Builder",
    "@corbits-builder/plugin-app-builder",
  );
  const alt = makeStubPlugin(
    "builder",
    "Alt Builder",
    "@corbits-builder/plugin-alt-builder",
  );
  const catalog = makeStubCatalog(
    [plugin],
    [{ handle: "builder", using: plugin, others: [alt] }],
  );

  let inFlight = 0;
  let maxInFlight = 0;
  const project = makeStubProject(
    async (result) => {
      inFlight += 1;
      if (inFlight > maxInFlight) maxInFlight = inFlight;
      await Bun.sleep(25);
      inFlight -= 1;
      return result;
    },
    { "demo.setting": "enabled" },
  );

  const output = await discoverFor(catalog as Catalog, project, {
    query: "builder",
  });

  expect(maxInFlight).toBe(4);
  const actionIndex = output.indexOf("builder: App Builder description");
  const planIndex = output.indexOf(planLine([]));
  const ownPlanIndex = output.indexOf(DISCOVER_OWN_PLAN);
  const moreIndex = output.indexOf(DISCOVER_MORE);
  const valuesIndex = output.indexOf("demo.setting");
  expect(actionIndex).toBeGreaterThanOrEqual(0);
  expect(planIndex).toBeGreaterThan(actionIndex);
  expect(ownPlanIndex).toBeGreaterThan(planIndex);
  expect(moreIndex).toBeGreaterThan(ownPlanIndex);
  expect(valuesIndex).toBeGreaterThan(moreIndex);
  expect(output).toContain("App Builder");
  expect(output).not.toContain("@corbits-builder/plugin-app-builder");
});

test("discoverFor skips project lookups on misses and uses a preloaded snapshot without fallback reads", async () => {
  const plugin = makeStubPlugin(
    "builder",
    "App Builder",
    "@corbits-builder/plugin-app-builder",
  );
  const catalog = makeStubCatalog([plugin], []);
  let lookups = 0;
  const project = makeStubProject(async () => {
    lookups += 1;
    throw new Error("unexpected project lookup");
  });

  const queryMiss = await discoverFor(catalog as Catalog, project, {
    query: "nonexistent-xyz",
  });
  expect(lookups).toBe(0);
  expect(queryMiss).toContain("nonexistent-xyz");

  const pluginMiss = await discoverFor(catalog as Catalog, project, {
    plugin: "nonexistent-xyz",
  });
  expect(lookups).toBe(0);
  expect(pluginMiss).toContain("nonexistent-xyz");

  const output = await discoverFor(
    catalog as Catalog,
    project,
    { query: "builder" },
    {
      state: EMPTY_PROJECT_STATE,
      following: [],
      plan: { steps: [] },
      values: { "demo.setting": "enabled" },
    },
  );
  expect(lookups).toBe(0);
  expect(output).toContain("builder: App Builder description");
  expect(output).toContain("enabled");
});
