import { describe, expect, test } from "bun:test";
import { CATALOG, loadCatalog, PLUGINS_FOLDER } from "./catalog.ts";
import { readPluginFolder, type Found } from "./declarations.ts";

async function expectReject(
  promise: Promise<unknown>,
  pattern: RegExp,
): Promise<void> {
  let caught: unknown;
  try {
    await promise;
  } catch (error) {
    caught = error;
  }
  expect(caught).toBeInstanceOf(Error);
  expect((caught as Error).message).toMatch(pattern);
}

function cloneWithManifest(
  source: Found,
  folder: string,
  overrides: Record<string, unknown>,
): Found {
  return {
    ...source,
    folder,
    manifest: {
      ...(source.manifest as Record<string, unknown>),
      ...overrides,
    },
  };
}

describe("catalog", () => {
  test("CATALOG.protectedValues includes every surface write across installed plugins", () => {
    const expected = [
      "publish.plan",
      "publish.go-ahead",
      "publish.take-down",
      "cloudflare.terms",
      "digitalocean.choice",
      "stakeholder-approvals.rounds",
      "layout.navigation",
      "layout.records",
      "layout.details",
      "design.theme",
      "design.tokens",
      "design.sliders",
      "design.overrides",
    ];
    for (const key of expected) {
      expect(CATALOG.protectedValues.has(key)).toBe(true);
    }
  });

  test("CATALOG.protectedValues excludes intent-only resource records like publish.holding", () => {
    expect(CATALOG.protectedValues.has("publish.holding")).toBe(false);
    expect(CATALOG.protectedValues.has("publish.release")).toBe(false);
    expect(CATALOG.protectedValues.has("publish.go-ahead")).toBe(true);
    expect(CATALOG.protectedValues.has("digitalocean.choice")).toBe(true);
    expect(CATALOG.protectedValues.has("cloudflare.terms")).toBe(true);
  });

  test("loadCatalog fails fast on duplicate plugin handles using real plugins", async () => {
    const installed = await readPluginFolder(PLUGINS_FOLDER);
    const first = installed[0];
    if (first === undefined) throw new Error("Expected installed plugins");
    const handle = String((first.manifest as { handle: string }).handle);

    await expectReject(
      loadCatalog([first, cloneWithManifest(first, `${first.folder}-dup`, {})]),
      new RegExp(`Duplicate plugin handle "${handle}"`),
    );
  });

  test("loadCatalog fails fast on duplicate value declarations across real plugins", async () => {
    const installed = await readPluginFolder(PLUGINS_FOLDER);
    const withValues = installed.find((each) => {
      const values = (each.manifest as { values?: Record<string, unknown> })
        .values;
      return values !== undefined && Object.keys(values).length > 0;
    });
    if (withValues === undefined)
      throw new Error("Expected a plugin with values");

    const cloned = cloneWithManifest(withValues, "values-dup", {
      handle: "values-dup",
      facts: {},
      actions: {},
      agents: {},
      credentials: {},
      plans: [],
    });

    await expectReject(
      loadCatalog([...installed, cloned]),
      /values-dup declares .+ which .+ declares too/,
    );
  });

  test("loadCatalog fails fast on duplicate fact declarations across real plugins", async () => {
    const installed = await readPluginFolder(PLUGINS_FOLDER);
    const withFacts = installed.find((each) => {
      const facts = (each.manifest as { facts?: Record<string, unknown> })
        .facts;
      return facts !== undefined && Object.keys(facts).length > 0;
    });
    if (withFacts === undefined)
      throw new Error("Expected a plugin with facts");

    const cloned = cloneWithManifest(withFacts, "facts-dup", {
      handle: "facts-dup",
      values: {},
      actions: {},
      agents: {},
      credentials: {},
      plans: [],
    });

    await expectReject(
      loadCatalog([...installed, cloned]),
      /facts-dup describes .+ which .+ describes too/,
    );
  });

  test("a removal may save only values its own plugin declares", async () => {
    const installed = await readPluginFolder(PLUGINS_FOLDER);
    const publish = installed.find(
      ({ manifest }) => (manifest as { handle: string }).handle === "publish",
    );
    if (publish === undefined) throw new Error("publish is not installed");
    const removal = {
      preRemovalCheck: () => ({ safe: true }),
      approval: {
        writes: ["cloudflare.terms"],
        onApprove: () => ({}),
        onCancel: () => ({}),
      },
    };
    await expectReject(
      loadCatalog(
        installed.map((each) =>
          each === publish
            ? {
                ...each,
                module: async (path: string) =>
                  path.endsWith("removal.ts") ? removal : each.module(path),
              }
            : each,
        ),
      ),
      /publish's removal approval writes cloudflare\.terms/,
    );
  });
});
