import { expect, test } from "bun:test";
import type { Catalog } from "./catalog.ts";
import { discoverFor, INPUT_SCHEMAS, type Project } from "./coordinator.ts";
import type { Choice, Plugin, SpecialistPlugin } from "./plugins.ts";
import { choiceText, DISCOVER_MORE, DISCOVER_OWN_PLAN } from "./text.ts";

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
  expect(text).toContain("select a plugin that is not installed");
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
  const track = async <T>(result: T): Promise<T> => {
    inFlight += 1;
    if (inFlight > maxInFlight) maxInFlight = inFlight;
    await Bun.sleep(25);
    inFlight -= 1;
    return result;
  };

  const project: Pick<Project, "state" | "following" | "plan" | "values"> = {
    state: () =>
      track({
        facts: new Set<string>(),
        personFacts: new Set<string>(),
        asksApprovals: false,
        checks: [],
        preferences: {},
      }),
    following: () => track([]),
    plan: () => track({ steps: [] }),
    values: () => track({ "demo.setting": "enabled" }),
  };

  const output = await discoverFor(catalog as Catalog, project as Project, {
    query: "builder",
  });

  expect(maxInFlight).toBe(4);
  const actionIndex = output.indexOf("builder: App Builder description");
  const planIndex = output.indexOf("Plan: none saved yet.");
  const ownPlanIndex = output.indexOf(DISCOVER_OWN_PLAN);
  const moreIndex = output.indexOf(DISCOVER_MORE);
  const valuesIndex = output.indexOf("Project values");
  expect(actionIndex).toBeGreaterThanOrEqual(0);
  expect(planIndex).toBeGreaterThan(actionIndex);
  expect(ownPlanIndex).toBeGreaterThan(planIndex);
  expect(moreIndex).toBeGreaterThan(ownPlanIndex);
  expect(valuesIndex).toBeGreaterThan(moreIndex);
  expect(output).toContain("App Builder");
  expect(output).not.toContain("@corbits-builder/plugin-app-builder");
});

test("discoverFor skips project lookups when no plugin matches", async () => {
  const plugin = makeStubPlugin(
    "builder",
    "App Builder",
    "@corbits-builder/plugin-app-builder",
  );
  const catalog = makeStubCatalog([plugin], []);
  let lookups = 0;
  const project: Pick<Project, "state" | "following" | "plan" | "values"> = {
    state: async () => {
      lookups += 1;
      return {
        facts: new Set<string>(),
        personFacts: new Set<string>(),
        asksApprovals: false,
        checks: [],
        preferences: {},
      };
    },
    following: async () => {
      lookups += 1;
      return [];
    },
    plan: async () => {
      lookups += 1;
      return { steps: [] };
    },
    values: async () => {
      lookups += 1;
      return {};
    },
  };

  const output = await discoverFor(catalog as Catalog, project as Project, {
    query: "nonexistent-xyz",
  });
  expect(lookups).toBe(0);
  expect(output).toContain("No plugin matches");
});

test("discoverFor uses batched discoverContext in a single call when available", async () => {
  const plugin = makeStubPlugin(
    "builder",
    "App Builder",
    "@corbits-builder/plugin-app-builder",
  );
  const catalog = makeStubCatalog([plugin], []);
  let batchCalls = 0;
  let fallbackCalls = 0;
  const project: Pick<
    Project,
    "discoverContext" | "state" | "following" | "plan" | "values"
  > = {
    discoverContext: async () => {
      batchCalls += 1;
      return {
        state: {
          facts: new Set<string>(),
          personFacts: new Set<string>(),
          asksApprovals: false,
          checks: [],
          preferences: {},
        },
        following: [],
        plan: { steps: [] },
        values: { "demo.setting": "enabled" },
      };
    },
    state: async () => {
      fallbackCalls += 1;
      throw new Error("should not call state");
    },
    following: async () => {
      fallbackCalls += 1;
      throw new Error("should not call following");
    },
    plan: async () => {
      fallbackCalls += 1;
      throw new Error("should not call plan");
    },
    values: async () => {
      fallbackCalls += 1;
      throw new Error("should not call values");
    },
  };

  const output = await discoverFor(catalog as Catalog, project as Project, {
    query: "builder",
  });
  expect(batchCalls).toBe(1);
  expect(fallbackCalls).toBe(0);
  expect(output).toContain("builder: App Builder description");
  expect(output).toContain("enabled");

  const miss = await discoverFor(catalog as Catalog, project as Project, {
    plugin: "nonexistent-xyz",
  });
  expect(batchCalls).toBe(1);
  expect(miss).toContain("No plugin");
});
