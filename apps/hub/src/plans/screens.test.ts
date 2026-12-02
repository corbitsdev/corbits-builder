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
import type {
  PlanViewChild,
  StoredPlanStep,
} from "@corbits-builder/schemas/plan";
import { type } from "arktype";
import type { createArtifactService } from "../artifacts/service.ts";
import { HOST, PLUGINS_FOLDER, SELECTIONS } from "../plugins/catalog.ts";
import type { Checks } from "../plugins/checks.ts";
import { projectRead, runTask, shownScreens } from "../plugins/screens.ts";
import { ProjectError } from "../projects/errors.ts";
import { mountPlanRoutes } from "./routes.ts";
import { createPlanService } from "./service.ts";

const installed = await readPluginFolder(PLUGINS_FOLDER);
const fixtures = await readPluginFolder(
  join(import.meta.dir, "../plugins/fixtures"),
);
const catalog = await loadCatalog([...installed, ...fixtures], HOST);

function tester(path: string, definition: unknown): Found {
  const found = fixtures.find(({ folder }) => folder === "tester");
  if (!found) throw new Error("the tester fixture is missing");
  return {
    folder: found.folder,
    manifest: found.manifest,
    has: found.has,
    text: found.text,
    files: found.files,
    module: async (each) => (each === path ? definition : found.module(each)),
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

const empty = { styles: undefined, stored: {}, materials: [] };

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

function hub(project: {
  artifacts: { kind: string; version: number }[];
  steps?: StoredPlanStep[];
  runs?: unknown[];
  stored?: Record<string, unknown>;
  manages?: boolean;
}) {
  const added: { step: unknown; goAhead: readonly string[] | undefined }[] = [];
  const app = new Hono<TenantEnv>();
  app.onError((error, c) => {
    if (error instanceof ProjectError)
      return c.json({ code: error.code }, error.status);
    throw error;
  });
  app.use("*", signedIn);
  const artifacts = {
    projectState: async () => empty,
    list: async () => ({ artifacts: project.artifacts, preferences: {} }),
    stepRuns: async () => project.runs ?? [],
    runs: async () => [],
    coordinatorTurn: async () => ({ working: false, since: undefined }),
    managesProject: async () => project.manages ?? true,
    projectFollowing: async () => [],
  } as unknown as ReturnType<typeof createArtifactService>;
  const checks = {
    latest: async () => ({
      records: [],
      appVersion: "v3",
      listed: { artifacts: project.artifacts, preferences: {} },
      state: read(project.stored).state,
    }),
  } as unknown as Checks;
  const { readPlan, evaluatePlan } = createPlanService(
    {} as DB["db"],
    artifacts,
    checks,
  );
  const plans = {
    authorizeAction: async () => {},
    projectPlan: async () => ({ steps: project.steps ?? [], updatedAt: null }),
    readPlan,
    evaluatePlan,
    addPlanStep: async (
      _actor: unknown,
      _project: unknown,
      step: unknown,
      told: { goAhead: readonly string[] | undefined },
    ) => {
      added.push({ step, goAhead: told.goAhead });
    },
  } as unknown as ReturnType<typeof createPlanService>;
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

const Values = type({ "+": "ignore", values: "Record<string, unknown>" });
const PRIVATE = "publish.keep";

test("what discover reads of the project gives a private value only to a caller who manages it, and only the plugin selections when asked for no values", async () => {
  const valuesFor = async (manages: boolean, query = "") => {
    const { app } = hub({
      artifacts: [],
      stored: { [PRIVATE]: "s3cret" },
      manages,
    });
    const response = await app.request("/project-1/discover-context" + query);
    expect(response.status).toBe(200);
    return Values.assert(await response.json()).values;
  };
  expect((await valuesFor(true))[PRIVATE]).toBe("s3cret");
  expect((await valuesFor(false))[PRIVATE]).toBeNull();
  expect(Object.keys(await valuesFor(true, "?includeValues=false"))).toEqual(
    SELECTIONS,
  );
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
