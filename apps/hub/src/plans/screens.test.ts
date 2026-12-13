import { expect, test } from "bun:test";
import { join } from "node:path";
import { Hono, type MiddlewareHandler } from "hono";
import type { DB } from "@intx/db";
import type { TenantEnv } from "@intx/hub-api";
import { defineScreen, defineTask } from "@corbits-builder/plugin";
import { loadCatalog } from "@corbits-builder/plugin-host/catalog";
import {
  readPluginFolder,
  type Found,
} from "@corbits-builder/plugin-host/folder";
import { planState } from "@corbits-builder/plugin-host/plan";
import type { ProjectRun } from "@corbits-builder/schemas/artifact";
import {
  DiscoverContext,
  PlanView,
  type PlanChildWrite,
  type PlanViewChild,
  type StoredPlan,
  type StoredPlanStep,
} from "@corbits-builder/schemas/plan";
import { type } from "arktype";
import { HOST, PLUGINS_FOLDER } from "../plugins/catalog.ts";
import type { Checks } from "../plugins/checks.ts";
import { projectFacts } from "../plugins/facts.ts";
import { projectRead, runTask, shownScreens } from "../plugins/screens.ts";
import { ProjectError } from "../projects/errors.ts";
import { mountPlanRoutes } from "./routes.ts";
import { createPlanService, pruneRetiredPlanSteps } from "./service.ts";

const installed = await readPluginFolder(PLUGINS_FOLDER);
const fixtures = await readPluginFolder(
  join(import.meta.dir, "../plugins/fixtures"),
);
const catalog = await loadCatalog([...installed, ...fixtures], HOST);
const empty = { styles: undefined, stored: {}, materials: [] };

function tester(path: string, definition: unknown): Found {
  const found = fixtures.find(({ folder }) => folder === "tester");
  if (!found) throw new Error("the tester fixture is missing");
  return {
    folder: found.folder,
    manifest: found.manifest,
    has: found.has,
    text: found.text,
    files: found.files,
    module: async (each) => {
      if (each === path) return definition;
      return found.module(each);
    },
  };
}

const signedIn: MiddlewareHandler<TenantEnv> = async (c, next) => {
  const at = new Date();
  c.set("tenant", {
    id: "tenant-1",
    name: "Tenant",
    slug: "tenant",
    domain: "tenant.test",
    parentId: null,
    config: {},
    createdAt: at,
    updatedAt: at,
  });
  c.set("principal", {
    id: "principal-1",
    tenantId: "tenant-1",
    kind: "user",
    refId: "user-1",
    status: "active",
    createdAt: at,
    updatedAt: at,
  });
  await next();
};

const read = (stored: Record<string, unknown> = {}) => ({
  state: { styles: undefined, stored, materials: [] },
  facts: new Set<string>(),
  steps: [],
  now: Date.parse("2026-11-20T10:00:00.000Z"),
  appVersion: undefined,
  coordinator: { working: false, since: undefined },
  runs: [],
  asking: [],
  manages: true,
});

function hub({
  artifacts: kinds,
  steps = [],
  runs = [],
  following = [],
}: {
  artifacts: { kind: string; version: number }[];
  steps?: StoredPlanStep[];
  runs?: ProjectRun[];
  following?: string[];
}) {
  const added: {
    step: PlanChildWrite;
    goAhead: readonly string[] | undefined;
  }[] = [];
  const app = new Hono<TenantEnv>();
  app.onError((error, c) => {
    if (error instanceof ProjectError)
      return c.json({ code: error.code }, error.status);
    throw error;
  });
  app.use("*", signedIn);
  const filed = kinds.map(({ kind, version }) => ({
    artifactId: `${kind}-1`,
    kind,
    title: kind,
    version,
    sha256: "0".repeat(64),
    filedAt: "2026-11-18T10:00:00.000Z",
  }));
  const artifacts = {
    projectState: async () => empty,
    stepRuns: async () => runs,
    runs: async () => [],
    stopRun: async () => {
      throw new Error("these tests stop no run");
    },
    coordinatorTurn: async () => ({ working: false, since: undefined }),
    managesProject: async () => true,
    projectFollowing: async () => following,
    saveStyleTokens: async () => {
      throw new Error("these tests save no design token");
    },
  } satisfies Parameters<typeof createPlanService>[1] &
    Parameters<typeof mountPlanRoutes>[2];
  const checks = {
    latest: async () => ({
      records: [],
      appVersion: "v3",
      listed: { artifacts: filed, preferences: {} },
      facts: projectFacts({
        artifacts: filed,
        preferences: {},
        checks: [],
      }),
    }),
    run: async () => {
      throw new Error("these tests run no check");
    },
  } satisfies Pick<Checks, "latest" | "run">;
  const plans = {
    authorizeAction: async () => {},
    workStanding: async () => ({ admitted: true }),
    pluginSettings: async () => ({}),
    projectPlan: async () => ({ steps, updatedAt: null }),
    readPlan: createPlanService({} as DB["db"], artifacts, checks).readPlan,
    addPlanStep: async (_actor, _project, step, told) => {
      added.push({ step, goAhead: told.goAhead });
      return {
        steps,
        updatedAt: new Date().toISOString(),
      };
    },
    coordinatorTeller: async () => undefined,
    savePlan: async () => {
      throw new Error("these tests save no plan");
    },
    declinePlanStep: async () => {
      throw new Error("these tests decline no step");
    },
    askPlanStep: async () => {
      throw new Error("these tests change no ask-first step");
    },
  } satisfies Parameters<typeof mountPlanRoutes>[1] &
    Pick<ReturnType<typeof createPlanService>, "projectPlan">;
  const conversation = async () =>
    Response.json({ runId: null, events: [], questions: [] });
  mountPlanRoutes(
    app,
    plans,
    artifacts,
    { saveStoredValues: async () => {} },
    conversation,
    checks,
  );
  const act = (plugin: string, action: string, input: unknown) =>
    app.request(`/project-1/plugins/${plugin}/actions/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input }),
    });
  return { app, added, act };
}

test("the coordinator's discover read passes its check and leaves out the ready-made plans that ended", async () => {
  const { app } = hub({
    artifacts: [{ kind: "user_manual", version: 1 }],
    following: ["build-web-app", "cloudflare-publish"],
  });
  const response = await app.request("/project-1/discover-context");
  const read = DiscoverContext.assert(await response.json());
  expect(read.facts).toContain("filed:user_manual");
  expect(read.following).toEqual(["cloudflare-publish"]);
});

test("a screen is listed, with its state, only while its state returns one, and one that throws is left out", async () => {
  const shown = (on: typeof catalog, stored: Record<string, unknown>) =>
    shownScreens(on, projectRead(on, read(stored)));
  expect(
    catalog.actions.some(
      ({ plugin, action }) => plugin === "tester" && action === "notes",
    ),
  ).toBe(false);
  expect(shown(catalog, {})).toEqual([]);
  expect(shown(catalog, { "tester.notes": "Try the save button" })).toEqual([
    {
      plugin: "tester",
      action: "notes",
      state: { notes: "Try the save button" },
      entries: [],
    },
  ]);
  const failing = await loadCatalog(
    [
      ...installed,
      tester(
        "./src/notes/definition.ts",
        defineScreen({
          places: { "main-pane": {} },
          state: () => {
            throw new Error("the notes screen broke");
          },
          input: type({ "+": "reject" }),
          output: type({ "+": "reject" }),
          describe: {
            summary: "Shows nothing.",
            when: "Never.",
            unless: "Always.",
            fields: {},
          },
        }),
      ),
    ],
    HOST,
  );
  expect(shown(failing, { "tester.notes": "Try the save button" })).toEqual([]);
});

test("a screen's entries each say where it stands at their own place", async () => {
  const entered = await loadCatalog(
    [
      ...installed,
      tester(
        "./src/notes/definition.ts",
        defineScreen({
          places: {
            "main-pane": {},
            "top-right": { status: () => ({ label: "Noted" }) },
          },
          state: (project) => project.value("tester.notes") ?? undefined,
          input: type({ "+": "reject" }),
          output: type({ "+": "reject" }),
          describe: {
            summary: "Shows the note.",
            when: "There is one.",
            unless: "There is none.",
            fields: {},
          },
        }),
      ),
    ],
    HOST,
  );
  expect(
    shownScreens(entered, projectRead(entered, read({ "tester.notes": "Hi" }))),
  ).toEqual([
    {
      plugin: "tester",
      action: "notes",
      state: "Hi",
      entries: [{ place: "top-right", status: { label: "Noted" } }],
    },
  ]);
});

test("the hub refuses a screen written to the contract before places", async () => {
  const old = loadCatalog(
    [
      ...installed,
      tester("./src/notes/definition.ts", {
        render: "plugin-bar",
        state: () => ({ notes: "Hi" }),
        input: type({ "+": "reject" }),
        output: type({ "+": "reject" }),
        describe: {
          summary: "Shows the note.",
          when: "There is one.",
          unless: "There is none.",
          fields: {},
        },
      }),
    ],
    HOST,
  );
  await expect(old).rejects.toThrow(
    "tester notes's definition render now goes under places",
  );
});

test("the hub refuses a screen placed where the room cannot draw it", async () => {
  const status = () => ({ label: "Noted" });
  const state = () => ({ notes: "Hi" });
  const refused = [
    { places: {}, message: "places the screen nowhere" },
    { places: { "main-pane": {} }, message: "but places none there" },
    {
      places: { "prompt-box": { size: "sm" } },
      message: "so its view needs a main-pane",
    },
    {
      places: { "main-pane": {}, "prompt-box": { size: "md" } },
      message: "in the main pane and as a card in the prompt box",
    },
    {
      places: { sidebar: {} },
      message: "places sidebar, which is not a place",
    },
    {
      places: { "top-right": { status } },
      state,
      message: "so it needs a state and a main-pane",
    },
    { says: { reply: "Say it." }, message: "says.reply is now" },
    {
      places: {
        "prompt-box": { size: "md", decision: { accept: "Yes", offer: "yes" } },
      },
      message: "decision offer must be a function",
    },
    {
      places: { "main-pane": {}, "prompt-box": { size: "sm" } },
      state,
      message: "prompt-box size sm draws a question's decision",
    },
  ];
  for (const { places, state, says, message } of refused)
    await expect(
      loadCatalog(
        [
          ...installed,
          tester("./src/notes/definition.ts", {
            places,
            state,
            input: type({ "+": "reject" }),
            output: type({ "+": "reject" }),
            describe: {
              summary: "Shows the note.",
              when: "There is one.",
              unless: "There is none.",
              fields: {},
              says,
            },
          }),
        ],
        HOST,
      ),
    ).rejects.toThrow(message);
});

test("a screen reads each plan step's id and title", () => {
  const step: PlanViewChild = {
    id: "deploy",
    title: "Put the app online",
    plugin: "tester",
    action: "test",
    input: {},
    askFirst: false,
    state: "running",
    finished: false,
    kind: "workflow",
  };
  expect(
    projectRead(catalog, Object.assign(read(), { steps: [step] })).plan,
  ).toMatchObject([{ id: "deploy", title: "Put the app online" }]);
});

test("the route refuses an action whose requires do not hold, adds it once they do, and gives the go-ahead to the same step not yet begun or finished", async () => {
  const change = {
    instruction: "Make the save button on the contact page save the form.",
  };
  const refused = hub({ artifacts: [] });
  const response = await refused.act("coder", "change", change);
  expect(response.status).toBe(409);
  expect(await response.json()).toEqual({ code: "action_requirement_unmet" });
  expect(refused.added).toEqual([]);
  const app = [{ kind: "app", version: 1 }];
  const ready = hub({ artifacts: app });
  expect((await ready.act("coder", "change", change)).status).toBe(200);
  expect(ready.added).toMatchObject([
    { step: { plugin: "coder", action: "change" }, goAhead: undefined },
  ]);
  const step = (id: string, instruction: string) => ({
    id,
    title: "Change the app",
    plugin: "coder",
    action: "change",
    input: { instruction },
    askFirst: true,
  });
  const planned = hub({
    artifacts: app,
    steps: [
      step("other", "Make the footer show the year it is now."),
      step("same", change.instruction),
    ],
  });
  expect((await planned.act("coder", "change", change)).status).toBe(200);
  expect(planned.added).toMatchObject([{ goAhead: ["same"] }]);
  const finished = hub({
    artifacts: app,
    steps: [step("same", change.instruction)],
    runs: [
      {
        runId: "run-1",
        plugin: "coder",
        action: "change",
        step: "same",
        status: "completed",
        startedAt: "2026-11-18T10:00:00.000Z",
        endedAt: "2026-11-18T10:05:00.000Z",
      },
    ],
  });
  expect((await finished.act("coder", "change", change)).status).toBe(200);
  expect(finished.added).toMatchObject([{ goAhead: ["same"] }]);
});

async function runNote(on: typeof catalog) {
  const task = on.tasks.find(
    ({ plugin, action }) => plugin === "tester" && action === "note",
  );
  if (!task) throw new Error("the tester note task is not installed");
  const saved: Record<string, unknown>[] = [];
  const told: string[] = [];
  const app = new Hono<TenantEnv>();
  app.use("*", signedIn);
  app.post("/", async (c) => {
    await runTask(
      c,
      "project-1",
      on,
      {
        task,
        read: projectRead(on, read()),
        input: { text: "the contact form" },
        teller: async () => async (note) => {
          told.push(note);
        },
      },
      {
        artifacts: {
          projectState: async () => empty,
          saveStyleTokens: async () => {
            throw new Error("a task saved a design token");
          },
        },
        values: {
          saveStoredValues: async (_actor, _project, values) => {
            saved.push(values);
          },
        },
      },
    );
    return c.body(null, 204);
  });
  expect((await app.request("/", { method: "POST" })).status).toBe(204);
  return { saved, told };
}

test("a task saves the values it returns, tells nothing without a note, and may write only its own plugin's values kept in the project's store", async () => {
  expect(await runNote(catalog)).toEqual({
    saved: [{ "tester.notes": "the contact form" }],
    told: [],
  });

  const writing = (writes: string[]) =>
    loadCatalog(
      [
        ...installed,
        tester(
          "./src/note/definition.ts",
          defineTask({
            says: "The person left the tester a note.",
            input: type({ "+": "reject" }),
            describe: { fields: {} },
            writes,
            run: () => ({ saves: [], note: "" }),
          }),
        ),
      ],
      HOST,
    );
  await expect(writing(["brand.guidelines"])).rejects.toThrow(
    "tester note writes brand.guidelines, which tester does not declare",
  );
});

test("a task that returns a note tells it once", async () => {
  const telling = await loadCatalog(
    [
      ...installed,
      tester(
        "./src/note/definition.ts",
        defineTask({
          says: "The person left the tester a note.",
          input: type({ "+": "reject", text: "string > 0" }),
          describe: { fields: { text: { about: "What to look into" } } },
          writes: ["tester.notes"],
          run: (_project, { text }) => ({
            saves: [{ name: "tester.notes", value: text }],
            note: `Look into: ${text}`,
          }),
        }),
      ),
    ],
    HOST,
  );
  expect((await runNote(telling)).told).toEqual([
    "Look into: the contact form",
  ]);
});

function createFakePlanDb(
  initialPlan: StoredPlan,
  principalId: string,
  principalKind: "user" | "agent",
) {
  let storedPlan = initialPlan;
  const whereResult = () => {
    const rows = [
      {
        status: "active",
        id: principalId,
        kind: principalKind,
        plan: storedPlan,
      },
    ];
    return Object.assign(Promise.resolve(rows), {
      for: async () => rows,
    });
  };
  const fakeDb = {
    select: () => ({ from: () => ({ where: whereResult }) }),
    update: () => ({
      set: (values: { plan: StoredPlan }) => ({
        where: async () => {
          storedPlan = values.plan;
        },
      }),
    }),
    query: {
      principalRole: { findMany: async () => [] },
      grant: {
        findMany: async () => [
          {
            id: "grant-1",
            resource: "*",
            action: "*",
            effect: "allow",
            origin: "system",
            conditions: null,
            expiresAt: null,
            roleId: null,
            principalId,
          },
        ],
      },
    },
    transaction: async <T>(fn: (tx: unknown) => Promise<T>) => fn(fakeDb),
  } as unknown as DB["db"];
  return { db: fakeDb, plan: () => storedPlan };
}

function createUserPlanApp(initialPlan: StoredPlan) {
  const fake = createFakePlanDb(initialPlan, "principal-1", "user");
  const app = new Hono<TenantEnv>();
  app.onError((error, c) => {
    if (error instanceof ProjectError)
      return c.json({ code: error.code }, error.status);
    throw error;
  });
  app.use("*", signedIn);
  const artifacts = {
    projectState: async () => empty,
    stepRuns: async () => [],
    runs: async () => [],
    stopRun: async () => {},
    coordinatorTurn: async () => ({ working: false, since: undefined }),
    managesProject: async () => true,
    projectFollowing: async () => [],
    saveStyleTokens: async () => {
      throw new Error("this test saves no design token");
    },
  } satisfies Parameters<typeof createPlanService>[1] &
    Parameters<typeof mountPlanRoutes>[2];
  const checks = {
    latest: async () => ({
      records: [],
      appVersion: undefined,
      listed: { artifacts: [], preferences: {} },
      facts: new Set<string>(),
    }),
    run: async () => {
      throw new Error("this test runs no check");
    },
  } satisfies Pick<Checks, "latest" | "run">;
  const service = createPlanService(fake.db, artifacts, checks);
  mountPlanRoutes(
    app,
    { ...service, pluginSettings: async () => ({}) },
    artifacts,
    { saveStoredValues: async () => {} },
    async () => Response.json({ runId: null, events: [], questions: [] }),
    checks,
  );
  const put = (steps: unknown[]) =>
    app.request("/project-1/plan", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ steps }),
    });
  return { app, plan: fake.plan, put };
}

test("legacy stored approval.of values read without 500 and survive unchanged on PUT /plan while new invalid kinds are rejected", async () => {
  const legacy: StoredPlanStep = {
    id: "legacy",
    title: "Build the app",
    plugin: "coder",
    action: "build",
    input: {},
    askFirst: false,
    approval: { of: ["app", "product-requirements"], when: "required" },
  };
  const { app, plan, put } = createUserPlanApp({
    steps: [legacy],
    updatedAt: "2026-11-20T10:00:00.000Z",
  });

  // GET /plan must not throw 500 on hyphenated legacy approval.of ("product-requirements").
  const getResponse = await app.request("/project-1/plan");
  expect(getResponse.status).toBe(200);
  const view = PlanView.assert(await getResponse.json());
  expect(view.steps).toHaveLength(1);
  const first = view.steps[0];
  if (!first || "steps" in first) throw new Error("expected a plan child step");
  expect(first.state).toBe("waiting");
  expect(first.needs?.join(" ")).toContain("product-requirements");

  // PUT /plan carrying over the unchanged legacy step while adding a valid step must succeed.
  const added = await put([
    legacy,
    {
      title: "Build again",
      plugin: "coder",
      action: "build",
      input: {},
      askFirst: false,
      approval: { of: ["product_requirements"], when: "required" },
    },
  ]);
  expect(added.status).toBe(200);
  expect(plan().steps).toHaveLength(2);

  // New steps with invalid approval.of must still be rejected with 400 invalid_plan.
  for (const invalid of ["app", "product-requirements"]) {
    const response = await put([
      legacy,
      {
        title: "Bad approval",
        plugin: "coder",
        action: "build",
        input: {},
        askFirst: false,
        approval: { of: [invalid], when: "required" },
      },
    ]);
    expect(response.status).toBe(400);
    expect(await response.json()).toEqual({ code: "invalid_plan" });
  }

  // Modifying an existing step's legacy approval to another invalid kind must also be rejected.
  const modified = await put([
    { ...legacy, approval: { of: ["product-requirements"], when: "required" } },
  ]);
  expect(modified.status).toBe(400);
  expect(await modified.json()).toEqual({ code: "invalid_plan" });
});

test("savePlan bridges inherited after references across removed steps, clears them when no ancestor survives, and still rejects invalid after writes", async () => {
  const planStep = (id: string, after?: string) => {
    const step: StoredPlanStep = {
      id,
      title: id,
      plugin: "coder",
      action: "build",
      input: {},
      askFirst: false,
    };
    if (after !== undefined) step.after = after;
    return step;
  };
  const fakeDb = createFakePlanDb(
    {
      steps: [
        planStep("req"),
        planStep("look"),
        planStep("layout", "look"),
        planStep("mockup", "layout"),
        planStep("sign"),
        planStep("build", "sign"),
        planStep("verify", "sign"),
        planStep("manual", "req"),
      ],
      updatedAt: "2026-11-20T10:00:00.000Z",
    },
    "agent-1",
    "agent",
  ).db;
  const service = createPlanService(
    fakeDb,
    {
      stepRuns: async () => [],
      runs: async () => [],
      stopRun: async () => {},
    },
    {
      latest: async () => ({
        records: [],
        appVersion: undefined,
        listed: { artifacts: [], preferences: {} },
        facts: new Set<string>(),
      }),
    },
  );
  const actor = { tenantId: "tenant-1", principalId: "agent-1" };

  // Removing "layout" bridges mockup.after to "look"; removing "sign" clears inherited after: "sign".
  const saved = await service.savePlan(
    actor,
    "project-1",
    [
      planStep("req"),
      planStep("look"),
      planStep("mockup"),
      planStep("build"),
      planStep("verify"),
      planStep("manual"),
    ],
    catalog,
  );
  expect(saved.steps).toEqual([
    planStep("req"),
    planStep("look"),
    planStep("mockup", "look"),
    planStep("build"),
    planStep("verify"),
    planStep("manual", "req"),
  ]);

  // Reordering a surviving step before its existing after target still fails with 400.
  await expect(
    service.savePlan(
      actor,
      "project-1",
      [
        planStep("manual"),
        planStep("req"),
        planStep("build"),
        planStep("verify"),
      ],
      catalog,
    ),
  ).rejects.toMatchObject({ status: 400, code: "plan_step_after_not_earlier" });

  // Adding a new step with a nonexistent after target still fails with 400.
  await expect(
    service.savePlan(
      actor,
      "project-1",
      [
        planStep("req"),
        planStep("build"),
        planStep("verify"),
        planStep("manual"),
        {
          title: "extra",
          plugin: "coder",
          action: "build",
          input: {},
          askFirst: false,
          after: "missing",
        },
      ],
      catalog,
    ),
  ).rejects.toMatchObject({ status: 400, code: "plan_step_after_not_earlier" });

  // A user PUT /plan removing A while still passing B(after: A) must fail with 400.
  const userPlan = createUserPlanApp({
    steps: [planStep("a"), planStep("b", "a")],
    updatedAt: "2026-11-20T10:00:00.000Z",
  });
  const dangling = await userPlan.put([planStep("b", "a")]);
  expect(dangling.status).toBe(400);
  expect(await dangling.json()).toEqual({
    code: "plan_step_after_not_earlier",
  });
});

test("saved missing steps are hidden on read, survive coordinator savePlan roundtrips, and newly written unknown steps still fail", async () => {
  const missingOptional: StoredPlanStep = {
    id: "old",
    title: "Old optional step",
    plugin: "removed",
    action: "legacy",
    input: {},
    askFirst: true,
    optional: true,
    declined: { by: "principal-1", at: "2026-11-20T10:00:00.000Z" },
  };
  const buildStep: StoredPlanStep = {
    id: "build",
    title: "Build the app",
    plugin: "coder",
    action: "build",
    input: {},
    askFirst: false,
    after: "old",
  };
  const groupStep: StoredPlanStep = {
    id: "group",
    title: "Build group",
    steps: [
      {
        id: "group-opt",
        title: "Grouped removed optional step",
        plugin: "removed",
        action: "legacy",
        input: {},
        askFirst: false,
        optional: true,
      },
      {
        id: "group-build",
        title: "Build in group",
        plugin: "coder",
        action: "build",
        input: {},
        askFirst: false,
        after: "group-opt",
      },
    ],
  };
  const emptiedGroup: StoredPlanStep = {
    id: "emptied-group",
    title: "Removed optional group",
    steps: [
      {
        id: "emptied-opt",
        title: "Only removed optional step",
        plugin: "removed",
        action: "legacy",
        input: {},
        askFirst: false,
        optional: true,
      },
    ],
  };
  const { app, put } = createUserPlanApp({
    steps: [missingOptional, buildStep, groupStep, emptiedGroup],
    updatedAt: "2026-11-20T10:00:00.000Z",
  });

  const getResponse = await app.request("/project-1/plan");
  expect(getResponse.status).toBe(200);
  const view = PlanView.assert(await getResponse.json());
  expect(view.steps).toHaveLength(2);
  expect(view.steps.map(({ id }) => id)).toEqual(["build", "group"]);
  const [shown, shownGroup] = view.steps;
  if (!shown || "steps" in shown) throw new Error("expected a plan child step");
  expect(shown.id).toBe("build");
  expect(shown.after).toBeUndefined();
  expect(shown.needs?.join(" ") ?? "").not.toContain("Old optional step");
  if (!shownGroup || !("steps" in shownGroup))
    throw new Error("expected a plan group step");
  expect(shownGroup.steps).toHaveLength(1);
  expect(shownGroup.steps[0]?.id).toBe("group-build");
  expect(shownGroup.steps[0]?.after).toBeUndefined();
  expect(shownGroup.steps[0]?.needs?.join(" ") ?? "").not.toContain(
    "Grouped removed optional step",
  );

  // Retired required steps from older versions are hidden on read so saved plans stay readable.
  expect(
    planState(
      catalog,
      [
        {
          id: "required-missing",
          title: "Missing required step",
          plugin: "removed",
          action: "legacy",
          input: {},
          askFirst: false,
        },
      ],
      {
        facts: new Set(),
        personFacts: new Set(),
        asksApprovals: true,
        stepApprovals: new Map(),
        checks: [],
        runs: [],
        questions: [],
      },
    ),
  ).toEqual([]);

  // New PUT /plan submissions must still refuse unknown optional steps.
  const refused = await put([
    {
      title: "Unknown optional step",
      plugin: "removed",
      action: "legacy",
      input: {},
      askFirst: false,
      optional: true,
    },
  ]);
  expect(refused.status).toBe(400);
  expect(await refused.json()).toEqual({ code: "plan_step_refused" });

  // Coordinator savePlan drops the hidden missing optional step without triggering kept_plan_step_removed.
  const fakeDb = createFakePlanDb(
    {
      steps: [missingOptional, buildStep],
      updatedAt: "2026-11-20T10:00:00.000Z",
    },
    "agent-1",
    "agent",
  ).db;
  const service = createPlanService(
    fakeDb,
    {
      stepRuns: async () => [],
      runs: async () => [],
      stopRun: async () => {},
    },
    {
      latest: async () => ({
        records: [],
        appVersion: undefined,
        listed: { artifacts: [], preferences: {} },
        facts: new Set<string>(),
      }),
    },
  );
  const saved = await service.savePlan(
    { tenantId: "tenant-1", principalId: "agent-1" },
    "project-1",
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
    catalog,
  );
  expect(saved.steps).toEqual([
    {
      id: "build",
      title: "Build the app",
      plugin: "coder",
      action: "build",
      input: {},
      askFirst: false,
    },
  ]);
});

test("pruneRetiredPlanSteps drops retired and unstarted invalid steps while preserving consent and started steps", async () => {
  const stored: StoredPlanStep[] = [
    {
      id: "step-build",
      title: "Build",
      plugin: "coder",
      action: "build",
      input: {},
      askFirst: false,
    },
    {
      id: "step-looks",
      title: "Retired look",
      plugin: "designer",
      action: "looks",
      input: {},
      after: "step-build",
      askFirst: false,
    },
    {
      id: "step-mockup-stale",
      title: "Unstarted stale mockup",
      plugin: "designer",
      action: "mockup",
      input: { concepts: 3 },
      after: "step-looks",
      askFirst: false,
    },
    {
      id: "step-mockup-declined",
      title: "Declined legacy mockup",
      plugin: "designer",
      action: "mockup",
      input: { concepts: 3 },
      after: "step-mockup-stale",
      optional: true,
      askFirst: false,
      declined: { by: "user-1", at: "2026-11-20T10:00:00.000Z" },
    },
    {
      id: "step-mockup-started",
      title: "Started legacy mockup",
      plugin: "designer",
      action: "mockup",
      input: { concepts: 3 },
      after: "step-mockup-declined",
      askFirst: false,
    },
  ];
  let written: { steps: StoredPlanStep[] } | undefined;
  const fakeDb = {
    transaction: async <T>(fn: (tx: unknown) => Promise<T>) =>
      fn({
        select: () => ({
          from: () => ({
            where: () => {
              const rows = [
                {
                  planStep: "step-mockup-started",
                  plugin: "designer",
                  action: "mockup",
                },
              ];
              return Object.assign(Promise.resolve(rows), {
                for: async () => [{ plan: { steps: stored, updatedAt: null } }],
              });
            },
          }),
        }),
        update: () => ({
          set: (patch: { plan: { steps: StoredPlanStep[] } }) => {
            written = patch.plan;
            return { where: async () => {} };
          },
        }),
      }),
  } as unknown as Parameters<typeof pruneRetiredPlanSteps>[0];

  await pruneRetiredPlanSteps(fakeDb, "project-1", catalog);
  expect(written?.steps.map((step) => step.id)).toEqual([
    "step-build",
    "step-mockup-declined",
    "step-mockup-started",
  ]);
  const declined = written?.steps.find(
    (step) => step.id === "step-mockup-declined",
  );
  expect(declined && "after" in declined ? declined.after : undefined).toBe(
    "step-build",
  );
});
