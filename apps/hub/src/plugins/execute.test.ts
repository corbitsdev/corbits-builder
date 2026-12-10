import { expect, test } from "bun:test";
import type { RuntimeCapabilities } from "@intx/types/runtime-capabilities";
import {
  gateOf,
  selfBlockingGate,
} from "@corbits-builder/plugin-host/coordinator";
import { planState, type PlanRecords } from "@corbits-builder/plugin-host/plan";
import { isFinished } from "@corbits-builder/plan";
import {
  PlanWrite,
  type PlanChildWrite,
  type PlanStepWrite,
  type PlanViewChild,
  type PlanViewStep,
  type StoredPlanChild,
} from "@corbits-builder/schemas/plan";
import { agentDecidesApprovals } from "../config/preferences.ts";
import { CATALOG } from "./catalog.ts";
import { personFacts, projectFacts, stepApprovals } from "./facts.ts";
import { createExecuteTools } from "./tools.ts";

const deployment = {
  source: {
    kind: "asset" as const,
    assetId: "asset",
    package: { format: "tarball" as const },
  },
  entry: "entry",
  pin: "@corbits-builder/coder@1.0.0",
  sourceOfferingIds: ["offering"],
  defaultSourceOfferingId: "offering",
};
const workflows = {
  "writer-product-requirements": deployment,
  "writer-build-plan": deployment,
  "writer-document": deployment,
  reviewer: deployment,
  coder: deployment,
  designer: deployment,
};

type Filed = { kind: string; version: number; approvedVersion?: number };
type Working = {
  runId: string;
  role: string;
  status: "running";
  state: "working";
  concept: string;
};

// The conversation of the project's last coder run, as the hub hands it back to carry on.
const savedState = {
  agent: {
    version: 1,
    turns: [
      {
        role: "user",
        content: [{ type: "text", text: "Build the app." }],
        timestamp: 0,
      },
    ],
    tokenUsage: {
      input: 0,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
      thinking: 0,
    },
    connectorState: null,
  },
};

// A project as the hub stores it, and what the coordinator's tools did to it.
function project(
  artifacts: Filed[],
  following: string[] = [],
  preferences: Record<string, string> = {},
  resume: () => Response | Promise<Response> = () =>
    Response.json({ stepState: savedState }),
  projectValues: Record<string, unknown> = {},
) {
  const plan: PlanViewStep[] = [];
  const inFlight: Working[] = [];
  const state = { artifacts, following, plan, inFlight };
  const deployed: unknown[] = [];
  const mailed: string[] = [];
  const approvals: unknown[] = [];
  const recorded: unknown[] = [];
  const fetch = async (path: string, init: RequestInit) => {
    let body;
    if (init.body) body = JSON.parse(String(init.body));
    if (path.endsWith("/workflows/deployments")) {
      deployed.push(body);
      return Response.json({
        id: "run-" + String(deployed.length),
        tenantId: "tenant",
        definitionAssetId: "asset",
        status: "deployed",
        createdAt: new Date(0).toISOString(),
      });
    }
    if (path.endsWith("/artifacts"))
      return Response.json({
        artifacts: state.artifacts.map(
          ({ kind, version, approvedVersion }) => ({
            kind,
            artifactId: kind,
            title: `${kind} title`,
            version,
            approvedVersion,
            sha256: "a".repeat(64),
            filedAt: new Date(0).toISOString(),
          }),
        ),
        inFlight: state.inFlight,
        appBuilt: false,
        preferences,
      });
    if (path.endsWith("/discover-context"))
      return Response.json({
        facts: [
          ...projectFacts({
            artifacts: state.artifacts,
            preferences,
            checks: [],
          }),
        ],
        personFacts: [...personFacts(state.artifacts)],
        asksApprovals: !agentDecidesApprovals(preferences),
        checks: [],
        following: state.following,
        steps: state.plan,
        values: Object.fromEntries(
          [...CATALOG.values.keys()].map((key) => [key, null]),
        ),
        plugins: {},
      });
    if (path.endsWith("/work-admission"))
      return Response.json({ admitted: true });
    if (path.endsWith("/following")) {
      if (body) state.following = body.following;
      return Response.json({ following: state.following });
    }
    if (path.endsWith("/run-actions")) {
      recorded.push(body);
      return Response.json(body);
    }
    if (path.includes("/values?")) {
      const keys = new URL(path, "http://hub").searchParams.get("keys") ?? "";
      return Response.json({
        values: Object.fromEntries(
          keys.split(",").map((key) => [key, projectValues[key] ?? null]),
        ),
      });
    }
    if (path.endsWith("/checks")) return Response.json({ checks: [] });
    if (path.endsWith("/resume-state/coder?offering=offering")) return resume();
    if (path.endsWith("/plan")) {
      if (body) state.plan = PlanWrite.assert(body).steps.map(stored);
      return Response.json({
        steps: state.plan,
        updatedAt: null,
        screens: [],
        asked: [],
      });
    }
    if (path.endsWith("/run-concepts")) {
      recorded.push(body);
      return Response.json(body);
    }
    if (path.endsWith("/artifact-approvals")) {
      approvals.push(body);
      return Response.json({ approvalId: "approval", artifacts: [] });
    }
    return Response.json({ code: "unexpected_route" }, { status: 404 });
  };
  const capabilities = {
    resolve: (name: string) => {
      if (name === "credentials")
        return { resolve: async () => ({ kind: "http", fetch }) };
      return {
        send: async (message: { content: string }) => {
          mailed.push(message.content);
        },
      };
    },
  } as unknown as RuntimeCapabilities;
  const tools = createExecuteTools({
    tenantId: "tenant",
    projectId: "project",
    domain: "example.invalid",
    workflows,
    maxResultBytes: 65536,
  })({ capabilities } as never);
  const call = (name: string, args: Record<string, unknown>) =>
    tools.run(
      { id: "call", name, arguments: args },
      new AbortController().signal,
    );
  return {
    state,
    deployed,
    mailed,
    approvals,
    recorded,
    execute: (asked: Record<string, unknown>) => call("execute", asked),
    // What the person answers before this execute call goes on, as Interchange asks before it runs.
    pause: (asked: Record<string, unknown>) =>
      tools.checkCall?.({ id: "call", name: "execute", arguments: asked }),
    discover: (args: Record<string, unknown>) => call("discover", args),
    plan: (args: Record<string, unknown>) => call("plan", args),
  };
}

// A plan step as the hub reads it back once saved: given an id, and not started.
let lastId = 0;
function storedChild(step: PlanChildWrite): PlanViewChild {
  const view: PlanViewChild = {
    id: step.id ?? `s${++lastId}`,
    title: step.title,
    plugin: step.plugin,
    action: step.action,
    input: step.input,
    askFirst: step.askFirst,
    state: "not_started",
    finished: false,
    kind: "workflow",
  };
  if (step.optional) view.optional = step.optional;
  if (step.approval) view.approval = step.approval;
  if (step.requires) view.requires = step.requires;
  return view;
}
function stepsOf(step: PlanViewStep | undefined) {
  if (step === undefined || !("steps" in step)) return [];
  return step.steps;
}
function stored(step: PlanStepWrite): PlanViewStep {
  if (!("steps" in step)) return storedChild(step);
  const group: PlanViewStep = {
    id: step.id ?? `s${++lastId}`,
    title: step.title,
    state: "not_started",
    finished: false,
    steps: step.steps.map(storedChild),
  };
  if (step.plan) group.plan = step.plan;
  return group;
}

const change = {
  instruction: "Change the app's font to Inter for all text, and nothing else.",
};
const build = {
  instruction:
    "Build the whole app as the requirements describe it, phone first.",
  starter: "web-app",
};
const coderBuild = { plugin: "coder", action: "build", input: build };
const designerMockup = {
  plugin: "designer",
  action: "mockup",
  input: {
    instruction:
      "Design a mockup of a dog-walking app for owners booking walks.",
    lookIdeas: "Friendly and warm, left to you.",
    concepts: [
      {
        label: "Friendly",
        direction:
          "Dog owners booking on their phones want something warm and simple.",
      },
    ],
    audience: "Dog owners booking walks for the week.",
    screens: ["Walks: the week's booked walks", "Book: a new walk"],
  },
};

test("execute refuses an unknown plugin and a bad input, pauses on a screen, and starts nothing", async () => {
  const empty = project([filed("app")]);
  const unknown = await empty.execute({
    plugin: "polish-app",
    action: "polish",
    input: change,
  });
  expect(unknown.isError).toBe(true);
  expect(unknown.content).toStartWith(
    '"polish-app" is not an installed plugin, so nothing was started.',
  );
  expect(unknown.content).toContain("coder change");

  const malformed = await empty.execute({ plugn: "coder", action: "change" });
  expect(malformed.isError).toBe(true);
  expect(malformed.content).toStartWith(
    "execute was not run, so nothing was started. 2 fields are wrong:\n  plugin: must be a string (was missing)\n  plugn: execute takes no plugn",
  );
  expect(malformed.content).toContain("What execute takes:\nInput:\n  plugin");

  const bad = await empty.execute({
    plugin: "coder",
    action: "change",
    input: { instruction: "Inter" },
  });
  expect(bad.isError).toBe(true);
  expect(bad.content).toStartWith(
    "coder change was not started. One field is wrong.\n\ninstruction: must be at least length 40",
  );

  expect(
    await empty.pause({ plugin: "designer", action: "pick-fonts" }),
  ).toEqual({
    plugin: "designer",
    action: "pick-fonts",
    input: {},
    resume: "result",
  });
  expect(await empty.pause({ plugin: "coder", action: "change" })).toBe(
    undefined,
  );
  expect(empty.deployed).toEqual([]);
});

function filed(kind: string, approved = false): Filed {
  if (approved) return { kind, version: 1, approvedVersion: 1 };
  return { kind, version: 1 };
}

test("coder change starts a coder on a project that holds only an imported app, and records no approval", async () => {
  const imported = project([filed("app")]);
  const started = await imported.execute({
    plugin: "coder",
    action: "change",
    input: change,
  });
  expect(started.isError).toBeUndefined();
  expect(JSON.parse(String(started.content))).toEqual({
    started: true,
    plugin: "coder",
    action: "change",
    runs: [{ runId: "run-1" }],
  });
  expect(imported.recorded).toEqual([
    { runId: "run-1", plugin: "coder", action: "change" },
  ]);
  expect(imported.deployed).toEqual([{ ...deployment, stepState: savedState }]);
  expect(imported.mailed[0]).toContain(change.instruction);
  expect(imported.mailed[0]).toContain(
    "save it with report_values, giving its name and value; it saves only these:\n- stack.language (text)",
  );
  expect(imported.approvals).toEqual([]);
  expect(imported.state.following).toEqual([]);
});

test("coder change does not tell the coder to call read_artifact for an attached brand guidelines file", async () => {
  const attached = project([filed("app")], [], {}, undefined, {
    "brand.guidelines": { file: "art-brand-1", name: "brand.pdf" },
  });
  const started = await attached.execute({
    plugin: "coder",
    action: "change",
    input: change,
  });
  expect(started.isError).toBeUndefined();
  expect(attached.mailed[0]).toContain("brand.pdf");
  expect(attached.mailed[0]).not.toContain("read_artifact");
});

test("coder change starts fresh without stepState when reading resume-state fails", async () => {
  const unavailable = project([filed("app")], [], {}, () =>
    Response.json({ code: "offering_not_found" }, { status: 404 }),
  );
  const started = await unavailable.execute({
    plugin: "coder",
    action: "change",
    input: change,
  });
  expect(started.isError).toBeUndefined();
  expect(JSON.parse(String(started.content))).toEqual({
    started: true,
    plugin: "coder",
    action: "change",
    runs: [{ runId: "run-1" }],
  });
  expect(unavailable.deployed).toEqual([deployment]);
});

test("coder build is refused without the filed requirements or build plan, and once an app exists", async () => {
  const empty = project([]);
  expect((await empty.execute(coderBuild)).content).toStartWith(
    [
      "coder build was not started. The project does not have what it needs yet.",
      "",
      "It needs one of these:",
      "  - the product requirements are filed (analyst analyse or writer write or writer write-requirements makes this true)",
      "  - the build plan is filed (analyst analyse or writer write or writer write-build-plan makes this true)",
    ].join("\n"),
  );
  expect(empty.deployed).toEqual([]);

  const built = project([filed("product_requirements"), filed("app")]);
  expect((await built.execute(coderBuild)).content).toStartWith(
    [
      "coder build was not started. The project does not have what it needs yet.",
      "",
      "It needs one of these:",
      "  - the project has no code yet",
    ].join("\n"),
  );
  expect(built.deployed).toEqual([]);
});

test("on build-web-app's steps, coder build waits for the person's go-ahead while they decide approvals, and otherwise starts with the step's advice", async () => {
  const following = project([filed("build_plan")]);
  await following.plan({ operation: "add", plan: "build-web-app" });
  // No one screen gives both the approval and the design choice, so execute refuses.
  expect(await following.pause(coderBuild)).toBeUndefined();
  const refused = await following.execute(coderBuild);
  expect(refused.content).toBe(
    [
      "coder build was not started. The project does not have what it needs yet.",
      "",
      'The plan step "Build the app" asks for the person\'s go-ahead first:',
      "  - the person approved a version of the build plan, or leaves approvals to you (writer approve makes this true)",
      "  - the person chose a design from the design options (designer review or designer choose makes this true)",
      "",
      "Start what makes these true first, or ask the person, then call execute again.",
    ].join("\n"),
  );
  expect(following.deployed).toEqual([]);

  const leftToBuilder = project([filed("build_plan")], [], {
    agent_decides_approvals: "yes",
  });
  await leftToBuilder.plan({ operation: "add", plan: "build-web-app" });
  const started = JSON.parse(
    String((await leftToBuilder.execute(coderBuild)).content),
  );
  expect(started.advice).toBe(
    'The plan step "Build the app" suggests doing this first: the person chose a design from the design options (designer review or designer choose makes this true). The plan orders the work so each step builds on what the one before made; this started without it.',
  );
  expect(leftToBuilder.deployed).toEqual([deployment]);
  // The one coder is started, and its start saves the starter as the project's stack.
  expect(leftToBuilder.recorded).toContainEqual(
    expect.objectContaining({
      runId: "run-1",
      plugin: "coder",
      action: "build",
      values: {
        "stack.starter": "web-app",
        "stack.checks":
          "bun install --frozen-lockfile\nbun run typecheck\nbun run build",
        "stack.run": {
          command: "bun run dev",
          port: "CLIENT_PORT",
          extraPorts: ["PORT"],
        },
        "stack.production": {
          install: "bun install --frozen-lockfile",
          build: "bun run build",
          start: "bun run start",
          port: "PORT",
          data: ["server/data"],
        },
      },
    }),
  );
});

test("a second plan step for coder build with no approval does not let the build start without the person's go-ahead", async () => {
  const following = project([
    filed("product_requirements"),
    filed("build_plan"),
  ]);
  await following.plan({ operation: "add", plan: "build-web-app" });
  const added = await following.plan({
    operation: "add",
    steps: [
      { title: "Build it now", plugin: "coder", action: "build", input: {} },
    ],
  });
  expect(added.isError).toBeUndefined();
  const twin = following.state.plan.at(-1)?.id;
  const unnamed = await following.execute(coderBuild);
  expect(unnamed.isError).toBe(true);
  expect(unnamed.content).toContain(
    'The plan step "Build the app" asks for the person\'s go-ahead first:',
  );
  const named = await following.execute({ ...coderBuild, step: twin });
  expect(named.isError).toBe(true);
  expect(named.content).toContain(
    'The plan step "Build the app" asks for the person\'s go-ahead first:',
  );
  expect(following.deployed).toEqual([]);
});

test("a cancelled step no longer holds back its action, though it asked first or was declined", async () => {
  const cancelledAsk = project([]);
  cancelledAsk.state.plan = [
    {
      id: "design",
      title: "Design the app",
      plugin: "designer",
      action: "mockup",
      input: {},
      askFirst: true,
      optional: true,
      declined: { by: "person", at: new Date(0).toISOString() },
      cancelled: { by: "person", at: new Date(0).toISOString() },
      state: "cancelled",
      finished: true,
      kind: "workflow",
    },
  ];
  expect((await cancelledAsk.execute(designerMockup)).isError).toBeUndefined();
});

test("designer mockup starts a designer with nothing filed, unless its build-web-app step waits on the requirements being approved", async () => {
  const alone = project([]);
  expect(
    JSON.parse(String((await alone.execute(designerMockup)).content)),
  ).toEqual({
    started: true,
    plugin: "designer",
    action: "mockup",
    runs: [{ runId: "run-1", concept: "Friendly" }],
    presents: ["designer choose", "designer review"],
  });
  expect(alone.deployed).toHaveLength(1);

  const following = project([filed("product_requirements")]);
  await following.plan({ operation: "add", plan: "build-web-app" });
  expect(await following.pause(designerMockup)).toEqual({
    plugin: "writer",
    action: "approve",
    input: { kinds: ["product_requirements"] },
    resume: "rerun",
  });
  const refused = await following.execute(designerMockup);
  expect(refused.isError).toBe(true);
  expect(following.deployed).toEqual([]);

  following.state.artifacts = [filed("product_requirements", true)];
  expect((await following.execute(designerMockup)).isError).toBeUndefined();
  expect(following.deployed).toHaveLength(1);
});

test("designer mockup with a design on file refuses a new concept, unless the call asks for another design", async () => {
  const designed = project([filed("design_option")]);
  const refused = await designed.execute(designerMockup);
  expect(refused.isError).toBe(true);
  expect(refused.content).toContain('"design_option title"');
  expect(designed.deployed).toEqual([]);

  const another = {
    ...designerMockup,
    input: { ...designerMockup.input, anotherDesign: true },
  };
  expect((await designed.execute(another)).isError).toBeUndefined();
  expect(designed.deployed).toHaveLength(1);
});

test("designer mockup starts up to five concepts at work, counting those already started, and refuses more", async () => {
  const busy = project([]);
  const designing = (concept: string): Working => ({
    runId: "run-" + concept,
    role: "designer",
    status: "running",
    state: "working",
    concept,
  });
  const another = {
    ...designerMockup,
    input: { ...designerMockup.input, anotherDesign: true },
  };
  busy.state.inFlight.push(...["A", "B", "C", "D"].map(designing));
  expect((await busy.execute(another)).isError).toBeUndefined();
  expect(busy.deployed).toHaveLength(1);

  busy.state.inFlight.push(designing("E"));
  const refused = await busy.execute(another);
  expect(refused.isError).toBe(true);
  expect(refused.content).toContain("too_many_concepts");
  expect(busy.deployed).toHaveLength(1);
});

test.each([
  [
    { navigation: "top-bar" },
    { "layout.navigation": "top-bar", "layout.details": null },
  ],
  [
    { records: "cards", details: "Big photos" },
    { "layout.records": "cards", "layout.details": "Big photos" },
  ],
])(
  "designer decide-layout's answer %o saves only the layout it picked",
  (output, values) => {
    const decideLayout = CATALOG.screens.find(
      ({ plugin, action }) =>
        plugin === "designer" && action === "decide-layout",
    );
    const answered = decideLayout?.answer(output, {});
    expect(answered?.ok && answered.values).toEqual(values);
  },
);

test("execute on build-web-app is turned to plan add, which puts the plan's steps on the project's plan and has it followed", async () => {
  const idea = project([filed("product_requirements", true)]);
  const refused = await idea.execute({ plugin: "build-web-app" });
  expect(refused.isError).toBe(true);
  expect(refused.content).toBe(
    'build-web-app is a ready-made plan, not an action, so it is neither started nor held as one step. Take it up with plan({ operation: "add", plan: "build-web-app" }), which puts its steps on the project\'s plan as a group and has the project follow it.',
  );
  expect(idea.state.following).toEqual([]);

  const added = await idea.plan({ operation: "add", plan: "build-web-app" });
  expect(added.isError).toBeUndefined();
  expect(idea.state.following).toEqual(["build-web-app"]);
  expect(idea.state.plan).toHaveLength(1);
  expect(added.content).toContain(
    "The project is now following the build-web-app plan.",
  );
  expect(added.content).toContain("# Build a web app from an idea");
  const again = await idea.plan({ operation: "add", plan: "build-web-app" });
  expect(again.content).toBe(
    'build-web-app was not added, so the plan was not changed: the project is already following it. Show the plan with plan({ operation: "show" }) to see where its steps stand.',
  );
  expect(idea.state.plan).toHaveLength(1);
  const shown = await idea.plan({ operation: "show" });
  expect(shown.content).toContain('"state":"not_started"');
  expect(shown.content).not.toContain('"finished"');
  const found = await idea.discover({ query: "build me an app" });
  expect(found.content).toContain("This project is following it.");
  expect(found.content).toContain(
    '  build: The project has no code yet and its requirements or build plan say what to build. Now: needs the person\'s go-ahead, which the step "Build the app" asks for: the person approved',
  );
  const guidance = await idea.discover({
    plugin: "coder",
    action: "build",
  });
  expect(guidance.content).toContain(
    "coder build: Has the coder build the project's code for the first time from the filed documents and, when one is chosen, the design. The documents are the assignment.\nUse it when: The project has no code yet and its requirements or build plan say what to build.\nNot when: The project already has code: use coder change for any change to it.\nRequires: the product requirements are filed and the project has no code yet; or the build plan is filed and the project has no code yet.\n",
  );
  expect(guidance.content).toContain(
    'Now: needs the person\'s go-ahead, which the step "Build the app" asks for: the person approved',
  );
});

test("on build-web-app, write-build-plan waits for design approval while the person decides approvals, proceeds under automatic approvals, and coder build does not wait on re-approval of a revised plan", async () => {
  const writeBuildPlan = {
    plugin: "writer",
    action: "write-build-plan",
    input: {
      instruction:
        "Write the build plan for the dog-walking app from the requirements and chosen design.",
    },
  };
  const recordsFor = (
    artifacts: Filed[],
    preferences: Record<string, string> = {},
  ): PlanRecords => ({
    facts: projectFacts({
      artifacts: artifacts.map((item) => ({ ...item, filedAt: "2026-01-01" })),
      preferences,
      checks: [],
    }),
    personFacts: personFacts(
      artifacts.map((item) => ({ ...item, filedAt: "2026-01-01" })),
    ),
    asksApprovals: preferences["agent_decides_approvals"] !== "yes",
    stepApprovals: new Map(),
    checks: [],
    runs: [],
    questions: [],
  });
  const reviewing = project([
    filed("product_requirements", true),
    filed("design_option"),
  ]);
  await reviewing.plan({ operation: "add", plan: "build-web-app" });
  const buildPlanStep = stepsOf(reviewing.state.plan[0]).find(
    (step) => step.plugin === "writer" && step.action === "write-build-plan",
  );
  if (!buildPlanStep) throw new Error("write-build-plan step missing");

  // State machine: while the person decides approvals, write-build-plan waits on design_chosen.
  const waitingRecords = recordsFor(reviewing.state.artifacts);
  expect(gateOf(buildPlanStep, waitingRecords).goAhead).toEqual([
    "design_chosen",
  ]);
  const waitingView = stepsOf(
    planState(CATALOG, reviewing.state.plan, waitingRecords)[0],
  ).find((step) => step.id === buildPlanStep.id);
  expect(waitingView?.state).toBe("waiting");

  const refused = await reviewing.execute(writeBuildPlan);
  expect(refused.isError).toBe(true);
  expect(reviewing.deployed).toEqual([]);

  // Once the person chooses a design, the gate clears and write-build-plan starts cleanly.
  reviewing.state.artifacts = [
    filed("product_requirements", true),
    filed("design_option"),
    filed("design", true),
  ];
  const chosenRecords = recordsFor(reviewing.state.artifacts);
  expect(gateOf(buildPlanStep, chosenRecords).goAhead).toEqual([]);
  const readyView = stepsOf(
    planState(CATALOG, reviewing.state.plan, chosenRecords)[0],
  ).find((step) => step.id === buildPlanStep.id);
  expect(readyView?.state).toBe("not_started");
  expect((await reviewing.execute(writeBuildPlan)).isError).toBeUndefined();
  expect(reviewing.deployed).toHaveLength(1);

  // When approvals are left to Builder, the gate clears and write-build-plan proceeds without blocking.
  const automatic = project(
    [filed("product_requirements"), filed("design_option")],
    [],
    { agent_decides_approvals: "yes" },
  );
  await automatic.plan({ operation: "add", plan: "build-web-app" });
  expect(
    gateOf(
      buildPlanStep,
      recordsFor(automatic.state.artifacts, { agent_decides_approvals: "yes" }),
    ).goAhead,
  ).toEqual([]);
  const started = await automatic.execute(writeBuildPlan);
  expect(started.isError).toBeUndefined();
  expect(JSON.parse(String(started.content)).started).toBe(true);
  expect(automatic.deployed).toHaveLength(1);

  // A plan revised after the person approved it is a new version; the build does not wait on it
  // again and no approval screen opens. Putting it to them again is the coordinator's call.
  reviewing.state.artifacts = [
    filed("product_requirements", true),
    filed("design", true),
    { kind: "build_plan", version: 2, approvedVersion: 1 },
  ];
  expect(await reviewing.pause(coderBuild)).toBeUndefined();
  expect((await reviewing.execute(coderBuild)).isError).toBeUndefined();
  expect(reviewing.deployed).toHaveLength(2);
});

test("on build-web-app, Write the user manual is required after app_exists and ends the plan once filed", async () => {
  // With an app built but no user manual yet, build-web-app stays open with a required manual step.
  const built = project([
    filed("product_requirements", true),
    filed("design", true),
    filed("build_plan", true),
    filed("app"),
  ]);
  await built.plan({ operation: "add", plan: "build-web-app" });
  expect(built.state.plan).toHaveLength(1);
  const manualStep = stepsOf(built.state.plan[0]).find(
    (step) => step.plugin === "writer" && step.action === "write",
  );
  expect(manualStep).toBeDefined();
  expect(manualStep?.optional).toBeUndefined();

  // Once the user manual is filed, filed:user_manual holds and build-web-app ends without being added.
  const documented = project([
    filed("product_requirements", true),
    filed("design", true),
    filed("build_plan", true),
    filed("app"),
    filed("user_manual"),
  ]);
  expect(
    projectFacts({
      artifacts: documented.state.artifacts.map((item) => ({
        ...item,
        filedAt: "2026-01-01",
      })),
      preferences: {},
      checks: [],
    }).has("filed:user_manual"),
  ).toBe(true);
  await documented.plan({ operation: "add", plan: "build-web-app" });
  expect(documented.state.plan).toEqual([]);
});

test("an optional screen step is done once the person answers it, and skipped when they hand approvals over", () => {
  const step = {
    id: "fonts",
    title: "Pick the fonts",
    plugin: "designer",
    action: "pick-fonts",
    input: {},
    askFirst: false,
    optional: true,
  };
  const answeredStep = {
    id: "fonts",
    title: "Pick the fonts",
    plugin: "designer",
    action: "pick-fonts",
    input: {},
    askFirst: false,
    optional: true,
    answered: { by: "person", at: new Date(0).toISOString() },
  };
  const stateOf = (saved: typeof step, asksApprovals: boolean) =>
    planState(CATALOG, [saved], {
      facts: new Set(),
      personFacts: new Set(),
      asksApprovals,
      stepApprovals: new Map(),
      checks: [],
      runs: [],
      questions: [],
    })[0]?.state;
  expect(stateOf(step, true)).toBe("not_started");
  expect(stateOf(answeredStep, true)).toBe("done");
  expect(stateOf(step, false)).toBe("skipped");
});

test("a start that makes other facts than the plan's one step for its action is tied to no step", async () => {
  const following = project([]);
  await following.plan({ operation: "add", plan: "build-web-app" });
  await following.execute({
    plugin: "writer",
    action: "write",
    input: {
      kind: "report",
      title: "Report",
      instruction: "Write a report on dog-walking demand in the city.",
    },
  });
  expect(following.deployed).toHaveLength(1);
  expect(following.recorded).toEqual([
    { runId: "run-1", plugin: "writer", action: "write" },
  ]);
});

test("a step held with no input is done once its run files what the run was given", () => {
  const step = {
    id: "write",
    title: "Write the user manual",
    plugin: "writer",
    action: "write",
    input: {},
    askFirst: false,
  };
  const view = planState(CATALOG, [step], {
    facts: new Set(["filed:user_manual"]),
    personFacts: new Set(),
    asksApprovals: true,
    stepApprovals: new Map(),
    checks: [],
    runs: [
      {
        runId: "run-writer",
        plugin: "writer",
        action: "write",
        step: "write",
        status: "completed",
        startedAt: new Date(0).toISOString(),
        endedAt: new Date(1).toISOString(),
      },
    ],
    questions: [],
  })[0];
  expect(view?.state).toBe("done");
});

const byPerson = { by: "person", at: new Date(2).toISOString() };
const reviewAsked = [{ plugin: "designer", action: "review" }];

const filedAt = (time: number) => new Date(time).toISOString();
// An option from an earlier pass has no plan step.
const earlierOption = {
  kind: "design_option",
  version: 1,
  filedAt: filedAt(0),
};
const optionForCraft = {
  kind: "design_option",
  version: 1,
  filedAt: filedAt(1),
  writtenFor: { step: "craft", version: 1, at: filedAt(1) },
};
const designChosenAt = (time: number) => ({
  kind: "design",
  version: 1,
  approvedVersion: 1,
  filedAt: filedAt(time),
});
// The design choice comes before the craft option, so the newer option waits for the person.
const newerOptionWaits = [designChosenAt(0), optionForCraft];
const optionChosen = [optionForCraft, designChosenAt(2)];
const decidedByBuilder = { agent_decides_approvals: "yes" };

test.each([
  {
    case: "not asked yet",
    design: newerOptionWaits,
    states: ["not_started", "done", "not_started"],
  },
  {
    case: "answered before a newer design",
    design: newerOptionWaits,
    review: { answered: byPerson },
    states: ["not_started", "needs_you", "done"],
  },
  {
    case: "declined",
    design: newerOptionWaits,
    review: { optional: true, declined: byPerson },
    states: ["not_started", "needs_you", "skipped"],
  },
  {
    case: "optional and never opened",
    design: newerOptionWaits,
    review: { optional: true },
    states: ["not_started", "needs_you", "not_started"],
  },
  {
    case: "optional and open in front of the person",
    design: newerOptionWaits,
    review: { optional: true },
    questions: reviewAsked,
    states: ["not_started", "done", "needs_you"],
  },
  {
    case: "behind a mockup not run yet once a design was chosen",
    design: [earlierOption, designChosenAt(0)],
    crafted: false,
    states: ["not_started", "not_started", "not_started"],
  },
  {
    case: "chosen with a second pass not crafted yet",
    design: optionChosen,
    secondPass: true,
    states: ["not_started", "done", "done", "not_started", "not_started"],
  },
  {
    case: "never asked once the person chose elsewhere",
    design: optionChosen,
    states: ["not_started", "done", "done"],
  },
  {
    case: "open after the person chose elsewhere",
    design: optionChosen,
    questions: reviewAsked,
    states: ["not_started", "done", "needs_you"],
  },
  {
    case: "never opened once Builder chose",
    design: optionChosen,
    preferences: decidedByBuilder,
    look: { answered: byPerson },
    planWritten: true,
    states: ["done", "done", "done"],
    finished: true,
  },
])(
  "a filed design with its review step $case asks the person on one row at most",
  ({
    design,
    review = {},
    look = {},
    questions = [],
    preferences = {},
    crafted = true,
    secondPass = false,
    planWritten = false,
    states,
    finished = false,
  }) => {
    const step = (id: string, plugin: string, action: string) => ({
      id,
      title: id,
      plugin,
      action,
      input: {},
      askFirst: false,
    });
    const run = (step: string, plugin: string, action: string) => ({
      runId: `run-${step}`,
      plugin,
      action,
      step,
      status: "completed" as const,
      startedAt: filedAt(0),
      endedAt: filedAt(1),
    });
    const artifacts = [
      { kind: "product_requirements", version: 1, approvedVersion: 1 },
      ...design,
    ];
    const runs: PlanRecords["runs"][number][] = [];
    if (crafted) runs.push(run("craft", "designer", "mockup"));
    if (planWritten) {
      artifacts.push({ kind: "build_plan", version: 1, approvedVersion: 1 });
      runs.push(run("plan", "writer", "write-build-plan"));
    }
    const steps: StoredPlanChild[] = [
      { ...step("look", "designer", "design-application"), ...look },
      step("craft", "designer", "mockup"),
      { ...step("review", "designer", "review"), ...review },
    ];
    if (secondPass) {
      steps.push(
        step("craft2", "designer", "mockup"),
        step("review2", "designer", "review"),
      );
    }
    steps.push({
      ...step("plan", "writer", "write-build-plan"),
      approval: { of: ["product_requirements", "design"], when: "optional" },
    });
    const [group] = planState(
      CATALOG,
      [{ id: "design", title: "design", steps }],
      {
        facts: projectFacts({ artifacts, preferences, checks: [] }),
        personFacts: personFacts(artifacts),
        asksApprovals: !agentDecidesApprovals(preferences),
        stepApprovals: stepApprovals(artifacts),
        checks: [],
        runs,
        questions,
      },
    );
    const rows = stepsOf(group).map((view): string => view.state);
    expect(rows.slice(0, -1)).toEqual([...states]);
    expect(group?.finished).toBe(finished);
  },
);

test("a step says what it makes, as its action's returns name it for its input", () => {
  const records = {
    facts: new Set<string>(),
    personFacts: new Set<string>(),
    asksApprovals: true,
    stepApprovals: new Map(),
    checks: [],
    runs: [],
    questions: [],
  };
  const step = (id: string, action: string, input: Record<string, unknown>) =>
    planState(
      CATALOG,
      [{ id, title: id, plugin: "writer", action, input, askFirst: false }],
      records,
    )[0];
  const makes = (view: ReturnType<typeof step>) => {
    if (!view || !("makes" in view)) return undefined;
    return view.makes;
  };
  expect(makes(step("requirements", "write-requirements", {}))).toEqual([
    "product_requirements",
  ]);
  expect(makes(step("manual", "write", { kind: "user_manual" }))).toEqual([
    "user_manual",
  ]);
  expect(makes(step("review", "review", { kind: "user_manual" }))).toBe(
    undefined,
  );
  expect(
    makes(
      planState(
        CATALOG,
        [
          {
            id: "build",
            title: "Build the app",
            plugin: "coder",
            action: "build",
            input: {},
            askFirst: false,
          },
        ],
        records,
      )[0],
    ),
  ).toEqual(["app"]);
});

test("taking the plan's group out stops the project following it", async () => {
  const following = project([]);
  await following.plan({ operation: "add", plan: "build-web-app" });
  const group = following.state.plan[0]?.id;
  await following.plan({ operation: "remove", stepIds: [group] });
  expect(following.state.plan).toEqual([]);
  expect(following.state.following).toEqual([]);
});

test("a step whose run ended blocked waits again rather than failing", () => {
  const step = {
    id: "mockup",
    title: "Draft the design",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
  };
  const ended = {
    runId: "run-designer",
    plugin: "designer",
    action: "mockup",
    step: "mockup",
    status: "cancelled" as const,
    startedAt: new Date(0).toISOString(),
    endedAt: new Date(1).toISOString(),
  };
  const viewOf = (run: typeof ended & { blocked?: { reason: string } }) =>
    planState(CATALOG, [step], {
      facts: new Set(),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs: [run],
      questions: [],
    })[0];
  expect(viewOf(ended)?.state).toBe("failed");
  const blocked = viewOf({
    ...ended,
    blocked: { reason: "The hub refused every file write." },
  });
  expect(blocked?.state).toBe("waiting");
  expect(blocked).toHaveProperty(
    "summary",
    "The hub refused every file write.",
  );
});

test("a group is finished once nothing in it is left to do, so an optional step that ran keeps it open", () => {
  const at = new Date(0).toISOString();
  const step = (
    id: string,
    marks: Partial<
      Pick<StoredPlanChild, "cancelled" | "declined" | "goAhead" | "optional">
    >,
  ): StoredPlanChild => {
    const made: StoredPlanChild = {
      id,
      title: id,
      plugin: "designer",
      action: "mockup",
      input: {},
      askFirst: false,
    };
    if (marks.cancelled) made.cancelled = marks.cancelled;
    if (marks.declined) made.declined = marks.declined;
    if (marks.goAhead) made.goAhead = marks.goAhead;
    if (marks.optional) made.optional = marks.optional;
    return made;
  };
  const cancelled = (id: string) =>
    step(id, { cancelled: { by: "person", at } });
  const optional = step("extra", { optional: true });
  const groupOf = (steps: StoredPlanChild[], runs: PlanRecords["runs"] = []) =>
    planState(CATALOG, [{ id: "group", title: "Publish", steps }], {
      facts: new Set(),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs,
      questions: [],
    })[0];
  expect(
    groupOf([cancelled("first"), cancelled("second"), optional]),
  ).toMatchObject({ state: "cancelled", finished: true });
  const wanted = step("extra", {
    optional: true,
    goAhead: { by: "person", at },
  });
  expect(groupOf([cancelled("first"), wanted])).toMatchObject({
    finished: false,
  });
  const declined = step("skipped", {
    optional: true,
    declined: { by: "person", at },
  });
  expect(groupOf([declined, cancelled("publish")])).toMatchObject({
    state: "cancelled",
    finished: true,
  });
  const blocked = {
    runId: "run",
    plugin: "designer",
    action: "mockup",
    step: "extra",
    status: "cancelled" as const,
    startedAt: at,
    endedAt: at,
    blocked: { reason: "The hub refused every file write." },
  };
  expect(
    groupOf([cancelled("first"), cancelled("second"), optional], [blocked]),
  ).toMatchObject({ state: "waiting", finished: false });
});

test("the plan offers the optional steps that can start only once nothing else is left to do", async () => {
  const idea = project([filed("app")]);
  const step = (
    id: string,
    state: PlanViewChild["state"],
    optional: boolean,
  ): PlanViewChild => ({
    id,
    title: id,
    plugin: "designer",
    action: "mockup",
    input: designerMockup.input,
    askFirst: false,
    optional,
    state,
    finished: isFinished(state),
    kind: "workflow",
  });
  const tried = step("tried", "failed", true);
  tried.runId = "run";
  idea.state.plan = [
    step("built", "done", false),
    tried,
    step("never", "not_started", true),
    step("held", "waiting", true),
  ];
  const offer = "Every other step is done.";
  expect((await idea.plan({ operation: "show" })).content).not.toContain(offer);
  tried.state = "done";
  tried.finished = true;
  expect((await idea.plan({ operation: "show" })).content).toContain(
    'yes or no before saying the work is done, and say which they left out: "never".',
  );
});

test("a step whose run is held on the person's approval needs them, and its group says so", () => {
  const step = {
    id: "build",
    title: "Build the app",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
  };
  const stateOf = (state: string) =>
    planState(CATALOG, [{ id: "group", title: "Build", steps: [step] }], {
      facts: new Set(),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs: [
        {
          runId: "run-designer",
          plugin: "designer",
          action: "mockup",
          step: "build",
          status: "running",
          state,
          startedAt: new Date(0).toISOString(),
        },
      ],
      questions: [],
    })[0];
  expect(stateOf("working")).toMatchObject({
    state: "running",
    steps: [{ state: "running" }],
  });
  expect(stateOf("approval")).toMatchObject({
    state: "needs_you",
    steps: [{ state: "needs_you" }],
  });
});

test("a step with several runs is at work while one is, then done by one that completed, however the others ended", () => {
  const step = {
    id: "design",
    title: "Design the look",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
  };
  const run = (
    runId: string,
    status: PlanRecords["runs"][number]["status"],
    startedAt: number,
    endedAt?: number,
  ) => {
    const record: PlanRecords["runs"][number] = {
      runId,
      plugin: "designer",
      action: "mockup",
      step: "design",
      status,
      startedAt: new Date(startedAt).toISOString(),
    };
    if (endedAt !== undefined) record.endedAt = new Date(endedAt).toISOString();
    return record;
  };
  const viewOf = (runs: PlanRecords["runs"]) =>
    planState(CATALOG, [step], {
      facts: new Set(["filed:design_option"]),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs,
      questions: [],
    })[0];
  const stoppedLater = [
    run("third", "cancelled", 2, 3),
    run("second", "failed", 1, 3),
  ];
  expect(viewOf([...stoppedLater, run("first", "running", 0)])).toMatchObject({
    state: "running",
    runId: "first",
  });
  expect(
    viewOf([...stoppedLater, run("first", "cancelled", 0, 3)]),
  ).toMatchObject({ state: "failed", runId: "third" });
  expect(
    viewOf([
      run("third", "cancelled", 2, 3),
      run("second", "cancelled", 1, 3),
      run("first", "completed", 0, 4),
    ]),
  ).toMatchObject({ state: "done", runId: "first" });
  // A try started after the completed run ended replaces it.
  expect(
    viewOf([run("again", "cancelled", 2, 3), run("first", "completed", 0, 1)]),
  ).toMatchObject({ state: "failed", runId: "again" });
  // A try that began the instant the completed run ended did not overlap it.
  expect(
    viewOf([run("again", "failed", 2, 3), run("first", "completed", 0, 2)]),
  ).toMatchObject({ state: "failed", runId: "again" });
});

test("a step with a run held on approval is still at work while another of its runs is", () => {
  const step = {
    id: "design",
    title: "Design the look",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
  };
  const held: PlanRecords["runs"][number] = {
    runId: "held",
    plugin: "designer",
    action: "mockup",
    step: "design",
    status: "running",
    state: "approval",
    startedAt: new Date(1).toISOString(),
    lastActivity: "Waiting for approval",
  };
  const working: PlanRecords["runs"][number] = {
    runId: "working",
    plugin: "designer",
    action: "mockup",
    step: "design",
    status: "running",
    startedAt: new Date(0).toISOString(),
    lastActivity: "Generating mockup",
  };
  const viewOf = (runs: PlanRecords["runs"]) =>
    planState(CATALOG, [step], {
      facts: new Set(),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs,
      questions: [],
    })[0];
  expect(viewOf([held, working])).toMatchObject({
    state: "running",
    runId: "working",
    startedAt: working.startedAt,
    summary: working.lastActivity,
  });
  expect(viewOf([held])).toMatchObject({
    state: "needs_you",
    runId: "held",
  });
});

test("a step is done once its own run finished and its result exists, never by an older result alone", () => {
  const step = {
    id: "revise",
    title: "Revise the design",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
  };
  const unplanned = {
    runId: "earlier",
    plugin: "designer",
    action: "mockup",
    status: "completed" as const,
    startedAt: new Date(0).toISOString(),
    endedAt: new Date(1).toISOString(),
  };
  const run = (runId: string, stepId: string) => ({
    runId,
    plugin: "designer",
    action: "mockup",
    step: stepId,
    status: "completed" as const,
    startedAt: new Date(2).toISOString(),
    endedAt: new Date(3).toISOString(),
  });
  const stateOf = (runs: PlanRecords["runs"]) =>
    planState(CATALOG, [step], {
      facts: new Set(["filed:design_option"]),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map(),
      checks: [],
      runs,
      questions: [],
    })[0]?.state;
  // Added while an older design exists, from a run of no step or of another plan's step.
  expect(stateOf([])).toBe("not_started");
  expect(stateOf([unplanned])).toBe("not_started");
  expect(stateOf([run("earlier", "first-mockup")])).toBe("not_started");
  // A first-time step whose own run filed the result.
  expect(stateOf([run("own", "revise"), unplanned])).toBe("done");
});

test("selfBlockingGate rejects steps waiting on approvals only their own action unlocks, and allows valid plans", async () => {
  const mockupStep = {
    title: "Design the look",
    plugin: "designer",
    action: "mockup",
    input: designerMockup.input,
    approval: { of: ["design"], when: "optional" as const },
  };
  const requirementsStep = {
    title: "Write requirements",
    plugin: "writer",
    action: "write-requirements",
    input: { instruction: "Write product requirements for the tracker." },
    approval: { of: ["product_requirements"], when: "required" as const },
  };
  const buildPlanStep = {
    title: "Write the build plan",
    plugin: "writer",
    action: "write-build-plan",
    input: { instruction: "Write the build plan from the chosen design." },
    approval: { of: ["design"], when: "optional" as const },
  };

  const state = (facts: readonly string[] = [], asksApprovals = true) => ({
    facts: new Set(facts),
    personFacts: new Set(facts),
    asksApprovals,
  });

  // Direct state-machine checks: self-waiting steps are refused when the prerequisite fact is absent.
  expect(selfBlockingGate(CATALOG, [mockupStep], state())?.step).toBe("1");
  expect(selfBlockingGate(CATALOG, [requirementsStep], state())?.step).toBe(
    "1",
  );
  // Optional self-approval is allowed when agents decide approvals, while required still refuses.
  expect(
    selfBlockingGate(CATALOG, [mockupStep], state([], false)),
  ).toBeUndefined();
  expect(
    selfBlockingGate(CATALOG, [requirementsStep], state([], false))?.step,
  ).toBe("1");
  // Allowed once the prerequisite fact already holds.
  expect(
    selfBlockingGate(CATALOG, [mockupStep], state(["filed:design_option"])),
  ).toBeUndefined();
  // Allowed when a later step waits on an earlier step's output.
  expect(
    selfBlockingGate(
      CATALOG,
      [{ ...mockupStep, approval: undefined }, buildPlanStep],
      state(),
    ),
  ).toBeUndefined();

  // Plan tool integration: refuses self-blocking plan without saving, accepts once prerequisite holds.
  const empty = project([]);
  const refused = await empty.plan({ operation: "set", steps: [mockupStep] });
  expect(refused.isError).toBe(true);
  expect(empty.state.plan).toEqual([]);

  const seeded = project([filed("design_option")]);
  const saved = await seeded.plan({ operation: "set", steps: [mockupStep] });
  expect(saved.isError).toBeUndefined();
  expect(seeded.state.plan).toHaveLength(1);
});

test("a filing step waits in needs_you until its work is approved by a downstream gate, then becomes done", () => {
  const reqStep: StoredPlanChild = {
    id: "requirements",
    title: "Write the requirements",
    plugin: "writer",
    action: "write-requirements",
    input: {},
    askFirst: false,
  };
  const designStep: StoredPlanChild = {
    id: "design",
    title: "Design the look",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
    approval: { of: ["product_requirements"], when: "optional" },
  };
  const completedRun: PlanRecords["runs"][number] = {
    runId: "run-req",
    plugin: "writer",
    action: "write-requirements",
    step: "requirements",
    status: "completed",
    startedAt: new Date(0).toISOString(),
    endedAt: new Date(1).toISOString(),
  };
  const awaiting = planState(CATALOG, [reqStep, designStep], {
    facts: new Set(["filed:product_requirements"]),
    personFacts: new Set(),
    asksApprovals: true,
    stepApprovals: new Map([
      ["requirements", ["approved:product_requirements"]],
    ]),
    checks: [],
    runs: [completedRun],
    questions: [],
  });
  expect(awaiting[0]?.state).toBe("needs_you");
  expect(awaiting[0]?.finished).toBe(false);
  expect(awaiting[1]?.state).toBe("waiting");

  // Once approved, the filing step is done and the downstream step can start.
  const approved = planState(CATALOG, [reqStep, designStep], {
    facts: new Set([
      "filed:product_requirements",
      "approved:product_requirements",
    ]),
    personFacts: new Set(["approved:product_requirements"]),
    asksApprovals: true,
    stepApprovals: new Map(),
    checks: [],
    runs: [completedRun],
    questions: [],
  });
  expect(approved[0]?.state).toBe("done");
  expect(approved[1]?.state).toBe("not_started");

  // When Builder decides approvals automatically, the filing step is done without waiting.
  const automatic = planState(CATALOG, [reqStep, designStep], {
    facts: new Set([
      "filed:product_requirements",
      "approved:product_requirements",
    ]),
    personFacts: new Set(),
    asksApprovals: false,
    stepApprovals: new Map([
      ["requirements", ["approved:product_requirements"]],
    ]),
    checks: [],
    runs: [completedRun],
    questions: [],
  });
  expect(automatic[0]?.state).toBe("done");

  // When no unfinished downstream step awaits approval, the filing step is done.
  const cancelledDesign: StoredPlanChild = {
    ...designStep,
    cancelled: { by: "person", at: new Date(2).toISOString() },
  };
  const noGate = planState(CATALOG, [reqStep, cancelledDesign], {
    facts: new Set(["filed:product_requirements"]),
    personFacts: new Set(),
    asksApprovals: true,
    stepApprovals: new Map([
      ["requirements", ["approved:product_requirements"]],
    ]),
    checks: [],
    runs: [completedRun],
    questions: [],
  });
  expect(noGate[0]?.state).toBe("done");

  // Rewritten requirements stay needs_you when a downstream required step previously failed or blocked.
  const failedDesignRun: PlanRecords["runs"][number] = {
    runId: "run-design-failed",
    plugin: "designer",
    action: "mockup",
    step: "design",
    status: "failed",
    startedAt: new Date(2).toISOString(),
    endedAt: new Date(3).toISOString(),
    error: "timed out",
  };
  const blockedDesignRun: PlanRecords["runs"][number] = {
    runId: "run-design-blocked",
    plugin: "designer",
    action: "mockup",
    step: "design",
    status: "cancelled",
    startedAt: new Date(2).toISOString(),
    endedAt: new Date(3).toISOString(),
    blocked: { reason: "hub refused write" },
  };
  for (const downstreamRun of [failedDesignRun, blockedDesignRun]) {
    const retrying = planState(CATALOG, [reqStep, designStep], {
      facts: new Set(["filed:product_requirements"]),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map([
        ["requirements", ["approved:product_requirements"]],
      ]),
      checks: [],
      runs: [downstreamRun, completedRun],
      questions: [],
    });
    expect(retrying[0]?.state).toBe("needs_you");
  }

  // An untouched optional downstream step does not hold completed requirements or its group in needs_you.
  const optionalDesign: StoredPlanChild = { ...designStep, optional: true };
  const optionalGroup = planState(
    CATALOG,
    [{ id: "group", title: "Plan", steps: [reqStep, optionalDesign] }],
    {
      facts: new Set(["filed:product_requirements"]),
      personFacts: new Set(),
      asksApprovals: true,
      stepApprovals: new Map([
        ["requirements", ["approved:product_requirements"]],
      ]),
      checks: [],
      runs: [completedRun],
      questions: [],
    },
  )[0];
  expect(optionalGroup).toMatchObject({
    state: "done",
    finished: true,
    steps: [{ id: "requirements", state: "done" }, { id: "design" }],
  });

  // A step that files a design_option waits in needs_you on design_chosen for a downstream gate.
  const buildPlanStep: StoredPlanChild = {
    id: "build-plan",
    title: "Write the build plan",
    plugin: "writer",
    action: "write-build-plan",
    input: {},
    askFirst: false,
    approval: { of: ["design"], when: "optional" },
  };
  const completedDesignRun: PlanRecords["runs"][number] = {
    runId: "run-design",
    plugin: "designer",
    action: "mockup",
    step: "design",
    status: "completed",
    startedAt: new Date(0).toISOString(),
    endedAt: new Date(1).toISOString(),
  };
  const awaitingDesign = planState(CATALOG, [designStep, buildPlanStep], {
    facts: new Set(["filed:design_option", "approved:product_requirements"]),
    personFacts: new Set(["approved:product_requirements"]),
    asksApprovals: true,
    stepApprovals: new Map([["design", ["design_chosen"]]]),
    checks: [],
    runs: [completedDesignRun],
    questions: [],
  });
  expect(awaitingDesign[0]?.state).toBe("needs_you");
  expect(awaitingDesign[1]?.state).toBe("waiting");
});
