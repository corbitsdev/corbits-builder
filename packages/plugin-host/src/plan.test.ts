import { expect, test } from "bun:test";
import type { Fact } from "@corbits-builder/plugin";
import type {
  PlanViewChild,
  StoredPlanStep,
} from "@corbits-builder/schemas/plan";
import type { Catalog } from "./catalog.ts";
import { planRefusal } from "./coordinator.ts";
import { planState, protectedSteps } from "./plan.ts";
import type { SpecialistPlugin, WorkflowAction } from "./plugins.ts";

const records = {
  facts: new Set<Fact>(),
  personFacts: new Set<Fact>(),
  asksApprovals: true,
};
// A check step that matches a failed record some earlier plan left.
const check: PlanViewChild = {
  id: "check",
  title: "Check the app",
  plugin: "tester",
  action: "check",
  input: {},
  askFirst: false,
  state: "failed",
  finished: false,
  kind: "check",
  checkId: "earlier",
};
const build: PlanViewChild = {
  id: "build",
  title: "Build the app",
  plugin: "builder",
  action: "build",
  input: {},
  askFirst: false,
  state: "not_started",
  finished: false,
  kind: "workflow",
};
const built: PlanViewChild = {
  id: "build",
  title: "Build the app",
  plugin: "builder",
  action: "build",
  input: {},
  askFirst: false,
  state: "done",
  finished: true,
  kind: "workflow",
  runId: "run",
};
const answered: PlanViewChild = {
  id: "ask",
  title: "Choose the look",
  plugin: "designer",
  action: "choose",
  input: {},
  askFirst: false,
  state: "done",
  finished: true,
  kind: "screen",
  answered: { by: "person", at: "2026-01-01T00:00:00.000Z" },
};

test("a plan is under way once one of its own steps has begun, not because a step matches an earlier record", () => {
  expect(protectedSteps([check, build], records)).toEqual([]);
  expect(protectedSteps([answered, build], records)).toEqual([
    { step: answered, reason: "done" },
    { step: build, reason: "underway" },
  ]);
  expect(protectedSteps([check, built], records)).toEqual([
    { step: check, reason: "underway" },
    { step: built, reason: "done" },
  ]);
});

test("a skipped step is not held for its approval, since it will not run", () => {
  const skipped: PlanViewChild = {
    id: "design",
    title: "Design the look",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
    approval: { of: ["product_requirements"], when: "required" },
    declined: { by: "person", at: "2026-01-01T00:00:00.000Z" },
    state: "skipped",
    finished: true,
    kind: "workflow",
  };
  expect(protectedSteps([skipped], records)).toEqual([]);
});

function testCatalog(): Catalog {
  const first = {
    plugin: "demo",
    name: "first",
    kind: "workflow",
    title: "First",
    summary: "First action",
    role: "writer",
    builder: { returns: [] },
    validate: (input: unknown) => {
      if (
        typeof input === "object" &&
        input !== null &&
        "count" in input &&
        (input as { count: unknown }).count !== 1
      )
        return { ok: false as const, text: "count must be 1" };
      return { ok: true as const, data: input };
    },
  } as unknown as WorkflowAction;
  const last = {
    plugin: "demo",
    name: "last",
    kind: "workflow",
    title: "Last",
    summary: "Last action",
    role: "coder",
    builder: { returns: [] },
    validate: (input: unknown) => ({ ok: true as const, data: input }),
  } as unknown as WorkflowAction;
  const plugin = {
    handle: "demo",
    builder: { runs: "specialist" },
    actions: [first, last],
  } as unknown as SpecialistPlugin;
  return {
    plugins: [plugin],
    installed: (handle: string) => (handle === "demo" ? plugin : undefined),
    action: (handle: string, name?: string) => {
      if (handle !== "demo") return undefined;
      if (name === "first") return first;
      if (name === "last") return last;
      return undefined;
    },
    factText: () => "",
  } as unknown as Catalog;
}

test("planState drops retired non-optional steps, bridges after pointers, and drops empty groups", () => {
  const catalog = testCatalog();
  const stored: StoredPlanStep[] = [
    {
      id: "a",
      title: "First",
      plugin: "demo",
      action: "first",
      input: {},
      askFirst: false,
    },
    {
      id: "b",
      title: "Retired required step",
      plugin: "demo",
      action: "removed-action",
      input: {},
      askFirst: false,
      after: "a",
    },
    {
      id: "empty-group",
      title: "Retired group",
      steps: [
        {
          id: "g1",
          title: "Retired child",
          plugin: "demo",
          action: "removed-action",
          input: {},
          askFirst: false,
        },
      ],
    },
    {
      id: "c",
      title: "Last",
      plugin: "demo",
      action: "last",
      input: {},
      askFirst: false,
      after: "b",
    },
  ];
  const view = planState(catalog, stored, {
    facts: new Set<Fact>(),
    personFacts: new Set<Fact>(),
    stepApprovals: new Map(),
    runs: [],
    checks: [],
    questions: [],
    asksApprovals: false,
  });
  expect(view.map((step) => step.id)).toEqual(["a", "c"]);
  const last = view[1];
  expect(last && !("steps" in last) ? last.after : undefined).toBe("a");
});

test("planRefusal keeps unchanged legacy step inputs on installed actions while refusing newly edited invalid inputs", () => {
  const catalog = testCatalog();
  const previous = new Map([
    ["legacy", { plugin: "demo", action: "first", input: { count: 3 } }],
  ]);
  expect(
    planRefusal(
      catalog,
      [
        {
          id: "legacy",
          title: "Legacy",
          plugin: "demo",
          action: "first",
          input: { count: 3 },
        },
      ],
      previous,
    ),
  ).toBeUndefined();
  expect(
    planRefusal(
      catalog,
      [
        {
          id: "legacy",
          title: "Legacy",
          plugin: "demo",
          action: "first",
          input: { count: 2 },
        },
      ],
      previous,
    ),
  ).toBeDefined();
});
