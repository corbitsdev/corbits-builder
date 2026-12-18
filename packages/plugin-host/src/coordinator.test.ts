import { expect, test } from "bun:test";
import {
  type PlanViewStep,
  PlanStepApprovalWrite,
  PlanView,
  PlanWrite,
  type StoredPlanChild,
} from "@corbits-builder/schemas/plan";
import type { Catalog } from "./catalog.ts";
import {
  execute,
  executePause,
  INPUT_SCHEMAS,
  managePlan,
  Plan,
  type Project,
} from "./coordinator.ts";
import { planState } from "./plan.ts";
import type { ScreenAction, SpecialistPlugin } from "./plugins.ts";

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

test("every field of the coordinator's tools, a plan step's included, is described in the schema the model reads", () => {
  for (const [tool, schema] of Object.entries(INPUT_SCHEMAS))
    expect(undescribed(schema, tool)).toEqual([]);
});

test("a declined screen step cannot be reopened while no open step for that screen remains", async () => {
  const screen = {
    kind: "screen",
    plugin: "review",
    action: "sign-off",
    name: "review sign-off",
    heldBack: false,
    builder: {},
    refusal: () => undefined,
  } as unknown as ScreenAction;
  const plugin = {
    builder: { handle: "review", runs: "specialist" },
    actions: [screen],
  } as unknown as SpecialistPlugin;
  const catalog = {
    installed: (handle: string) => (handle === "review" ? plugin : undefined),
    action: (handle: string, name?: string) =>
      handle === "review" && name === "sign-off" ? screen : undefined,
  } as unknown as Catalog;
  const projectWith = (steps: readonly PlanViewStep[]) =>
    ({
      plan: async () => ({ steps }),
      workStanding: async () => ({ admitted: true }),
    }) as unknown as Project;
  const openStep: PlanViewStep = {
    id: "sign-off-2",
    title: "Get sign-off",
    plugin: "review",
    action: "sign-off",
    input: {},
    askFirst: false,
    optional: true,
    state: "not_started",
    finished: false,
    kind: "screen",
  };
  const declinedStep: PlanViewStep = {
    ...openStep,
    id: "sign-off-1",
    declined: { by: "person", at: "2026-06-01T12:00:00.000Z" },
    state: "skipped",
    finished: true,
  };
  const asked = { plugin: "review", action: "sign-off" };

  const declinedProject = projectWith([declinedStep]);
  expect(await executePause(catalog, declinedProject, asked)).toBeUndefined();
  const outcome = await execute(catalog, declinedProject, asked);
  expect(outcome.isError).toBe(true);
  expect(outcome.content).toContain("Get sign-off");

  const reopenedProject = projectWith([declinedStep, openStep]);
  expect(await executePause(catalog, reopenedProject, asked)).toEqual({
    plugin: "review",
    action: "sign-off",
    input: {},
    resume: "result",
  });
});

test("coordinator Plan tool validates approval.of while preserving legacy approvals on add and read", async () => {
  const step = (of: string[]) => ({
    title: "Build the app",
    plugin: "coder",
    action: "build",
    input: {},
    askFirst: false,
    approval: { of, when: "required" as const },
  });
  for (const valid of ["build_plan", "design"]) {
    expect(
      PlanStepApprovalWrite.allows({ of: [valid], when: "required" }),
    ).toBe(true);
  }
  for (const invalid of [
    "",
    "product-requirements",
    "app",
    "material",
    "design_option",
    "approval_package",
  ]) {
    expect(
      PlanStepApprovalWrite.allows({ of: [invalid], when: "required" }),
    ).toBe(false);
  }
  expect(Plan.allows({ operation: "set", steps: [step(["build_plan"])] })).toBe(
    true,
  );
  expect(Plan.allows({ operation: "set", steps: [step(["app"])] })).toBe(false);
  expect(
    Plan.allows({
      operation: "set",
      steps: [{ title: "Build", steps: [step(["design"])] }],
    }),
  ).toBe(true);
  expect(
    Plan.allows({
      operation: "set",
      steps: [{ title: "Build", steps: [step(["app"])] }],
    }),
  ).toBe(false);

  const approvalOfs: unknown[] = [];
  const collectApprovalOf = (node: unknown) => {
    if (Array.isArray(node)) {
      for (const item of node) collectApprovalOf(item);
      return;
    }
    if (typeof node !== "object" || node === null) return;
    if (
      "approval" in node &&
      typeof node.approval === "object" &&
      node.approval !== null &&
      "properties" in node.approval &&
      typeof node.approval.properties === "object" &&
      node.approval.properties !== null &&
      "of" in node.approval.properties
    ) {
      approvalOfs.push(node.approval.properties.of);
    }
    for (const value of Object.values(node)) collectApprovalOf(value);
  };
  collectApprovalOf(INPUT_SCHEMAS.plan);
  expect(approvalOfs.length).toBeGreaterThan(0);
  for (const approvalOf of approvalOfs) {
    const text = JSON.stringify(approvalOf);
    expect(text).not.toContain("(?!");
    expect(text).not.toContain('"const"');
    expect(text).not.toContain('"anyOf"');
    expect(approvalOf).toMatchObject({
      items: {
        type: "string",
        pattern: "^[a-z][a-z0-9_]{0,63}$",
      },
    });
  }
  const legacyStep: PlanViewStep = {
    ...step(["app", "product-requirements"]),
    id: "legacy",
    state: "waiting",
    finished: false,
    kind: "workflow",
  };
  expect(
    PlanWrite.allows({
      steps: [{ ...step(["app", "product-requirements"]), id: "legacy" }],
    }),
  ).toBe(true);
  expect(
    PlanView.allows({
      steps: [legacyStep],
      updatedAt: "2026-01-01T00:00:00.000Z",
      screens: [],
      asked: [],
    }),
  ).toBe(true);

  const action = {
    kind: "workflow",
    plugin: "coder",
    action: "build",
    name: "coder build",
    builder: {},
    validate: (input: unknown) => ({ ok: true, input }),
  };
  const plugin = {
    builder: { handle: "coder", runs: "specialist" },
    actions: [action],
  } as unknown as SpecialistPlugin;
  const catalog = {
    plugins: [plugin],
    actions: [action],
    installed: (handle: string) => {
      if (handle === "coder") return plugin;
      return undefined;
    },
    action: (handle: string, name?: string) => {
      if (handle === "coder" && name === "build") return action;
      return undefined;
    },
    makers: () => [],
    factText: (fact: string) => fact,
  } as unknown as Catalog;
  let savedSteps: unknown[] = [];
  const project = {
    state: async () => ({
      facts: new Set<string>(),
      personFacts: new Set<string>(),
      asksApprovals: true,
      checks: [],
    }),
    following: async () => [],
    setFollowing: async () => {},
    plan: async () => ({ steps: [legacyStep] }),
    savePlan: async (steps: unknown[]) => {
      savedSteps = steps;
    },
  } as unknown as Project;

  const added = await managePlan(catalog, project, {
    operation: "add",
    steps: [step(["product_requirements"])],
  });
  expect(added.isError).toBeUndefined();
  expect(savedSteps).toHaveLength(2);
  expect(savedSteps[0]).toMatchObject({
    id: "legacy",
    approval: { of: ["app", "product-requirements"], when: "required" },
  });

  const rejected = await managePlan(catalog, project, {
    operation: "add",
    steps: [step(["app"])],
  });
  expect(rejected.isError).toBe(true);

  const [deduped] = planState(
    catalog,
    [{ ...step(["build_plan", "build_plan"]), id: "dedup" }],
    {
      facts: new Set<string>(),
      personFacts: new Set<string>(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs: [],
      questions: [],
    },
  );
  expect(deduped).toBeDefined();
  if (!deduped || "steps" in deduped) throw new Error("expected a child step");
  expect(deduped.needs).toEqual(["approved:build_plan"]);
});

test("skipping an intermediate step keeps waiting on its earlier prerequisite", async () => {
  const chooseLook = {
    kind: "screen",
    plugin: "designer",
    action: "choose-look",
    name: "designer choose-look",
    heldBack: false,
    builder: {},
    refusal: () => undefined,
  } as unknown as ScreenAction;
  const decideLayout = {
    kind: "screen",
    plugin: "designer",
    action: "decide-layout",
    name: "designer decide-layout",
    heldBack: false,
    builder: {},
    refusal: () => undefined,
  } as unknown as ScreenAction;
  const craft = {
    kind: "workflow",
    plugin: "designer",
    action: "craft",
    name: "designer craft",
    agent: "craft",
    builder: { start: { agent: "craft" } },
    validate: (input: unknown) => ({ ok: true, input }),
  };
  const actions = [chooseLook, decideLayout, craft];
  const plugin = {
    builder: { handle: "designer", runs: "specialist", credentials: {} },
    actions,
  } as unknown as SpecialistPlugin;
  const catalog = {
    plugins: [plugin],
    actions,
    screens: [chooseLook, decideLayout],
    agents: new Map(),
    installed: (handle: string) => {
      if (handle === "designer") return plugin;
      return undefined;
    },
    action: (handle: string, name?: string) =>
      actions.find((each) => each.plugin === handle && each.action === name),
    makers: () => [],
    factText: (fact: string) => fact,
  } as unknown as Catalog;

  const cases = [
    { asksApprovals: false, declined: undefined },
    {
      asksApprovals: true,
      declined: { by: "person" as const, at: "2026-06-01T12:00:00.000Z" },
    },
  ];
  for (const { asksApprovals, declined } of cases) {
    const layoutStep: StoredPlanChild = {
      id: "layout",
      title: "Decide the layout",
      plugin: "designer",
      action: "decide-layout",
      input: {},
      askFirst: false,
      optional: true,
      after: "look",
    };
    if (declined !== undefined) layoutStep.declined = declined;
    const view = planState(
      catalog,
      [
        {
          id: "look",
          title: "Choose the look",
          plugin: "designer",
          action: "choose-look",
          input: {},
          askFirst: false,
        },
        layoutStep,
        {
          id: "craft",
          title: "Craft your design",
          plugin: "designer",
          action: "craft",
          input: {},
          askFirst: false,
          after: "layout",
        },
      ],
      {
        facts: new Set<string>(),
        personFacts: new Set<string>(),
        asksApprovals,
        stepApprovals: new Map(),
        checks: [],
        runs: [],
        questions: [],
      },
    );
    const [, layoutView, craftView] = view;
    if (!layoutView || "steps" in layoutView)
      throw new Error("expected layout step");
    if (!craftView || "steps" in craftView)
      throw new Error("expected craft step");
    expect(layoutView.state).toBe("skipped");
    expect(craftView.state).toBe("waiting");
    expect(craftView.needs).toEqual(["waits for: Choose the look"]);

    const project = {
      state: async () => ({
        facts: new Set<string>(),
        personFacts: new Set<string>(),
        asksApprovals,
        checks: [],
      }),
      following: async () => [],
      plan: async () => ({ steps: view }),
      workStanding: async () => ({ admitted: true }),
    } as unknown as Project;
    expect(
      await executePause(catalog, project, {
        plugin: "designer",
        action: "craft",
      }),
    ).toEqual({
      plugin: "designer",
      action: "choose-look",
      input: {},
      resume: "result",
    });
  }
});

test("execute answers the runs it started to the model and hands the spawns of the start back to the host", async () => {
  const craft = {
    kind: "workflow",
    plugin: "designer",
    action: "craft",
    name: "designer craft",
    agent: "craft",
    builder: { start: { agent: "craft" }, returns: [], writes: [] },
    validate: (input: unknown) => ({ ok: true, input }),
  };
  const plugin = {
    builder: { handle: "designer", runs: "specialist", credentials: {} },
    actions: [craft],
  } as unknown as SpecialistPlugin;
  const catalog = {
    plugins: [plugin],
    actions: [craft],
    screens: [],
    agents: new Map(),
    installed: (handle: string) => (handle === "designer" ? plugin : undefined),
    action: (handle: string, name?: string) =>
      handle === "designer" && name === "craft" ? craft : undefined,
    makers: () => [],
    factText: (fact: string) => fact,
  } as unknown as Catalog;
  const started: unknown[] = [];
  const project = {
    state: async () => ({
      facts: new Set<string>(),
      personFacts: new Set<string>(),
      asksApprovals: false,
      checks: [],
    }),
    following: async () => [],
    plan: async () => ({ steps: [] }),
    workStanding: async () => ({ admitted: true }),
    start: async (_action: unknown, input: unknown) => {
      started.push(input);
      return {
        runs: [{ runId: "r-child" }],
        notStarted: [],
        spawns: [{ childRunId: "r-child", content: "Craft it." }],
      };
    },
  } as unknown as Project<{ childRunId: string; content: string }>;

  const outcome = await execute(catalog, project, {
    plugin: "designer",
    action: "craft",
    input: { instruction: "a calm look" },
  });
  expect(started).toEqual([{ instruction: "a calm look" }]);
  expect(outcome.isError).toBeUndefined();
  expect(JSON.parse(outcome.content)).toEqual({
    started: true,
    plugin: "designer",
    action: "craft",
    runs: [{ runId: "r-child" }],
  });
  expect(outcome.spawns).toEqual([
    { childRunId: "r-child", content: "Craft it." },
  ]);
});
