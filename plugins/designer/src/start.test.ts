import { describe, expect, test } from "bun:test";
import type { Concept, Filed, StarterProject } from "@corbits-builder/plugin";
import bakeryTokens from "../tokens/corner-bakery.tokens.json";
import { quickDesignById } from "./design-application/quick-designs.ts";
import starter from "./start.ts";

const unused = () => {
  throw new Error("the designer's start does not call this");
};

const filed: Filed = {
  versions: new Map(),
  approved: () => undefined,
  document: unused,
  design: unused,
  startHere: () => undefined,
};

const BAKERY = quickDesignById("corner-bakery");
if (!BAKERY) throw new Error("no such quick design");
const SAMPLE = {
  "design.sample-html":
    "<!doctype html><html><body><h1>Takings</h1></body></html>",
};
const DESIGN = {
  "design.theme": BAKERY.id,
  "design.tokens": { [BAKERY.id]: BAKERY.tokens },
};
// The sample page and the design the person chose, which a new app's first design starts from.
const CHOSEN = { ...SAMPLE, ...DESIGN };

// A project with these facts and saved values, which records each designer's assignment.
function projectWith(
  facts: readonly string[],
  values: Readonly<Record<string, unknown>> = CHOSEN,
) {
  const assignments = new Map<string, string>();
  const project: StarterProject = {
    appStarters: new Map(),
    heldBack: unused,
    state: async () => ({
      facts: new Set(facts),
      personFacts: new Set(),
      asksApprovals: true,
      checks: [],
      preferences: {},
    }),
    values: async (names) =>
      Object.fromEntries(names.map((name) => [name, values[name] ?? null])),
    working: async () => [],
    startConcepts: async ({ concepts, assignment }) =>
      concepts.map((concept: Concept, index) => {
        assignments.set(concept.label, assignment(filed, concept));
        return { concept: concept.label, runId: `run-${index}` };
      }),
    startAlone: unused,
    deploy: unused,
  };
  return { project, assignments };
}

const LOOK = {
  label: "Workbench",
  direction: "Café owners work through takings and bills in tables.",
};
const OWN = {
  label: "Quiet ledger",
  direction: "Warm paper, ink-black text and one muted green.",
};
const task = {
  instruction:
    "Design the screens of a bookkeeping app for small cafés: the day's takings and the supplier bills.",
  lookIdeas: "They left the look to us.",
};

const start = (input: Record<string, unknown>, project: StarterProject) =>
  starter.run({ workflow: "designer" }, input, project, "");

const refusal = async (promise: Promise<unknown>) => {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error.message;
  }
  throw new Error("the designer started");
};

describe("the person's chosen design", () => {
  const FILED = ["filed:product_requirements"];

  test.each<[string, string, string]>([
    ["a quick design", BAKERY.id, BAKERY.name],
    [
      "a set the person composed",
      "custom",
      "Linen colors with Warm classic fonts",
    ],
  ])("names the concept for %s", async (_what, theme, name) => {
    const { project, assignments } = projectWith(FILED, {
      ...SAMPLE,
      "design.theme": theme,
      "design.tokens": {
        [theme]: {
          ...bakeryTokens,
          $description: "Linen colors with Warm classic fonts.",
        },
      },
    });
    await start({ ...task, concepts: [OWN] }, project);
    expect([...assignments.keys()]).toEqual([name]);
  });

  test("refuses a set that is no token file", async () => {
    const { project, assignments } = projectWith(FILED, {
      ...SAMPLE,
      "design.theme": "corner-bakery",
      "design.tokens": { "corner-bakery": { light: { primary: "#764a9c" } } },
    });
    await refusal(start({ ...task, concepts: [LOOK] }, project));
    expect(assignments.size).toBe(0);
  });

  test("refuses a theme that names no saved set", async () => {
    const { project, assignments } = projectWith(FILED, {
      ...SAMPLE,
      "design.theme": "custom",
      "design.tokens": { [BAKERY.id]: BAKERY.tokens },
    });
    await refusal(start({ ...task, concepts: [LOOK] }, project));
    expect(assignments.size).toBe(0);
  });
});

describe("a new app's first design", () => {
  const refused: [string, Record<string, unknown>][] = [
    ["with no sample page", DESIGN],
    ["with no design chosen", { ...SAMPLE, "look.color-primary": "#1f6f4a" }],
  ];
  for (const [when, values] of refused)
    test(`is refused ${when}`, async () => {
      const { project, assignments } = projectWith(
        ["filed:product_requirements"],
        values,
      );
      await refusal(start({ ...task, concepts: [OWN] }, project));
      expect(assignments.size).toBe(0);
    });

  test.each([
    ["naming a full theme", { concepts: [LOOK] }],
    ["asking for a theme of its own", { concepts: [OWN], createTheme: true }],
  ])("%s starts with neither saved", async (_what, input) => {
    const { project, assignments } = projectWith(
      ["filed:product_requirements"],
      {},
    );
    await start({ ...task, ...input }, project);
    expect(assignments.size).toBe(1);
  });

  test.each(["filed:design_option", "app_exists"])(
    "with %s, a theme of its own starts with neither saved",
    async (fact) => {
      const { project, assignments } = projectWith(
        ["filed:product_requirements", fact],
        {},
      );
      await start({ ...task, concepts: [OWN], createTheme: true }, project);
      expect(assignments.size).toBe(1);
    },
  );
});

describe("the start gate", () => {
  // A later pass, so only the missing theme can hold the concept back.
  test.each<[string, Record<string, unknown>]>([
    ["nothing saved", {}],
    [
      "the person's layout answers alone",
      { "layout.navigation": "sidebar", "layout.records": "table" },
    ],
  ])("refuses a concept with no theme with %s", async (_what, values) => {
    const { project, assignments } = projectWith(
      ["filed:product_requirements", "filed:design_option"],
      values,
    );
    await refusal(start({ ...task, concepts: [OWN] }, project));
    expect(assignments.size).toBe(0);
  });

  test("refuses with no guidance on what to design", async () => {
    const { project } = projectWith([]);
    const text = await refusal(start({ ...task, concepts: [LOOK] }, project));
    expect(text).toContain("Nothing tells the designer what to design");
    expect(text).toContain("audience");
    expect(text).not.toContain("No theme for");
  });

  const themes: [string, Record<string, unknown>, string[]][] = [
    ["a theme", { concepts: [LOOK] }, []],
    ["the person's brand saved", { concepts: [OWN] }, ["look.color-primary"]],
    ["a request to create one", { concepts: [OWN], createTheme: true }, []],
  ];
  for (const [source, input, saved] of themes)
    test(`starts with a theme from ${source}`, async () => {
      const values = Object.fromEntries(saved.map((name) => [name, "#1f6f4a"]));
      const { project, assignments } = projectWith(
        ["filed:product_requirements"],
        { ...CHOSEN, ...values },
      );
      await start({ ...task, ...input }, project);
      expect(assignments.size).toBe(1);
    });

  const guidance: [string, string[], Record<string, unknown>][] = [
    ["filed requirements", ["filed:product_requirements"], {}],
    ["an app", ["app_exists"], {}],
    [
      "an audience and screens",
      [],
      {
        audience: "Café owners closing the day's books.",
        screens: ["Today: the day's takings", "Bills: what is owed to whom"],
      },
    ],
  ];
  for (const [source, facts, input] of guidance)
    test(`starts with guidance from ${source}`, async () => {
      const { project, assignments } = projectWith(facts);
      await start({ ...task, concepts: [LOOK], ...input }, project);
      expect(assignments.size).toBe(1);
    });

  test("an audience alone, without screens, is not guidance", async () => {
    const { project } = projectWith([]);
    const text = await refusal(
      start({ ...task, concepts: [LOOK], audience: "Café owners." }, project),
    );
    expect(text).toContain("Nothing tells the designer what to design");
  });
});
