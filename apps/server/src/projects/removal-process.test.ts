import { afterEach, beforeEach, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as aiModule from "@corbits-builder/ai";
import { takeDownAgreed } from "@corbits-builder/publish-contract";
import {
  ProjectSummaryList,
  ProjectView,
} from "@corbits-builder/schemas/project";
import * as authModule from "../auth/auth.ts";
import { Router } from "../auth/router.ts";
import { coordinatorTools } from "../coordinator/commands.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { Store, type ProjectRecord } from "../db/store.ts";
import { completeRun, failRun } from "./agent-output.ts";
import { Projects } from "./projects.ts";
import { makeStubTarget } from "./session-mbt-harness.ts";
import { Session } from "./session.ts";
import { WORDING } from "./wording.ts";

const AT = "2026-01-01T00:00:00.000Z";
const TENANT = "ws-removal";
const REPORT = { reply: "Done.", wrote: [], presents: null };
const release = (target: string, url = `https://${target}.test`) => ({
  "publish.release": { target, url, version: 1, at: AT },
});
const holding = (target: string) => ({
  "publish.holding": {
    target,
    place: "DigitalOcean",
    since: AT,
    costs: "$6 a month",
  },
});
const BOTH = { ...release("cloudflare"), ...holding("digitalocean") };

let dataDirectory: string;
let forwarder: Forwarder;
let store: Store;
let projects: Projects;
let router: Router;
let credentials: Set<string>;
/** Whether the coordinator's turns end by themselves. */
let turnsEnd: boolean;
let waiting: (() => void)[];
const spies: { mockRestore(): void }[] = [];
const opened: Session[] = [];

beforeEach(async () => {
  await migrate();
  dataDirectory = await mkdtemp(join(tmpdir(), "builder-removal-"));
  forwarder = new Forwarder({ resolve: async () => undefined } as never);
  credentials = new Set();
  turnsEnd = false;
  waiting = [];
  const open = Session.open.bind(Session);
  spies.push(
    spyOn(Session, "open").mockImplementation(async (...args) => {
      const session = await open(...args);
      opened.push(session);
      return session;
    }),
    spyOn(Session.prototype, "sandbox").mockResolvedValue({
      target: makeStubTarget(),
      close: async () => {},
    }),
    spyOn(aiModule, "createModelInference").mockImplementation(() => ({
      complete: async (_input, _context, signal) => {
        if (!turnsEnd)
          await new Promise<void>((resolve) => {
            waiting.push(resolve);
            signal?.addEventListener("abort", () => resolve(), { once: true });
          });
        if (signal?.aborted)
          return {
            ok: false as const,
            error: {
              code: "aborted" as const,
              message: "Stopped by user.",
              retryable: false,
            },
          };
        return {
          ok: true as const,
          output: {
            turn: {
              role: "assistant" as const,
              at: new Date().toISOString(),
              content: [{ type: "text" as const, text: "Noted." }],
            },
            stopReason: "end" as const,
            usage: {
              input: 1,
              output: 1,
              cacheRead: 0,
              cacheWrite: 0,
              thinking: 0,
            },
          },
        };
      },
    })),
    spyOn(authModule, "personOf").mockReturnValue({
      id: "u1",
      name: "U",
      email: "u@e",
    }),
    spyOn(authModule, "mayChange").mockReturnValue(true),
    spyOn(authModule, "requireWorkspaceChange").mockImplementation(() => {}),
  );
  store = await Store.open();
  store.save = async () => {};
  mount();
});

afterEach(async () => {
  endTurns();
  await projects.stop();
  for (const spy of spies.splice(0)) spy.mockRestore();
  opened.length = 0;
  forwarder.stop();
  await rm(dataDirectory, { recursive: true, force: true });
});

/** A server on the same data, as after a restart when there was one before. */
function mount() {
  projects = new Projects(
    store,
    {
      profileFor: () => "test",
      modelFor: async () => ({
        provider: "openrouter",
        model: "test-model",
        baseURL: "http://127.0.0.1:1",
        key: "test-key",
      }),
      pluginAccess: () => ({
        hasCredential: async (name: string) => credentials.has(name),
        credential: async () => undefined,
        workStanding: async () => ({ admitted: true }),
        pluginSettings: () => ({}),
        preferences: () => ({}),
      }),
      pluginSettings: () => ({}),
    } as never,
    dataDirectory,
    forwarder,
  );
  router = new Router(store);
  projects.mount(router);
}

function endTurns() {
  turnsEnd = true;
  for (const resolve of waiting.splice(0)) resolve();
}

async function call(projectId: string, method: string, path = "", body = {}) {
  const response = await router.fetch(
    new Request(
      `http://localhost/api/tenants/${TENANT}/projects/${projectId}${path}`,
      {
        method,
        ...(method === "GET" ? {} : { body: JSON.stringify(body) }),
      },
    ),
  );
  return {
    status: response.status,
    body: (await response.json()) as Record<string, unknown>,
  };
}
const view = async (id: string) =>
  ProjectView.assert((await call(id, "GET")).body);
const removal = async (id: string) => (await view(id)).removal;
const status = async (id: string) => (await removal(id)).status;
const shownKeys = async (id: string) =>
  (await removal(id)).blockers.map(({ key }) => key);
/** Where each approved step stands, as the plan shows it. */
const steps = async (id: string) =>
  (await removal(id)).approved.map(({ state }) => state);
const start = async (id: string) =>
  call(id, "POST", "/removal", { approved: await shownKeys(id) });
const cancel = (id: string) => call(id, "DELETE", "/removal");
const actOn = (id: string, plugin: string, action: string, input: object) =>
  call(id, "POST", `/plugins/${plugin}/actions/${action}`, { input });
const messages = async (id: string) =>
  (
    (await call(id, "GET", "/conversation")).body["messages"] as {
      text: string;
    }[]
  ).map(({ text }) => text);

const sessionOf = () => {
  const session = opened.at(-1);
  if (session === undefined) throw new Error("the project did not open");
  return session;
};
const save = (values: Record<string, unknown>) =>
  sessionOf().project.record({ type: "values.saved", values });

/** An open project that recorded these values. */
async function projectWith(
  projectId: string,
  values: Record<string, unknown>,
): Promise<ProjectRecord> {
  const record: ProjectRecord = {
    projectId,
    tenantId: TENANT,
    title: "Shop",
    status: "active",
    shippedAt: null,
    profile: "test",
    createdAt: AT,
    updatedAt: AT,
  };
  store.state.projects.push(record);
  expect((await call(projectId, "GET", "/plan")).status).toBe(200);
  await save(values);
  return record;
}

/** What one of the coordinator's commands answers it. */
async function command(name: string, input: Record<string, unknown>) {
  const session = sessionOf();
  const tool = coordinatorTools(session).find((each) => each.name === name);
  if (tool === undefined) return undefined;
  const result = await tool.run(input, { cwd: session.coordinatorWorkspace });
  return typeof result === "string" ? result : result.content;
}
const next = () => command("removal", { operation: "next" });
const execute = (plugin: string) =>
  command("execute", { plugin, action: "remove" });
const run = (runId: string, plugin: string) =>
  sessionOf().project.record({
    type: "run.started",
    run: { runId, plugin, action: "remove", workflow: plugin, role: plugin },
  });
const report = (runId: string) =>
  completeRun(sessionOf(), sessionOf().run(runId), "agent", "again", REPORT);
const agreed = (target: string) =>
  takeDownAgreed(sessionOf().project.data.values, target);

async function until(check: () => Promise<boolean>) {
  const limit = Date.now() + 4000;
  while (!(await check())) {
    if (Date.now() > limit) throw new Error("it never came");
    await Bun.sleep(5);
  }
}
const stands = (id: string, expected: string) =>
  until(async () => (await status(id)) === expected);

test("one start takes down two targets, one at a time, and leaves the project ready", async () => {
  await projectWith("two", BOTH);
  expect((await start("two")).status).toBe(200);
  expect([agreed("cloudflare"), agreed("digitalocean")]).toEqual([true, true]);
  expect(await status("two")).toBe("removing");

  expect(await steps("two")).toEqual(["to_do", "to_do"]);
  expect(await next()).toBe("builder execute cloudflare remove");
  await run("r1", "cloudflare");
  expect(await next()).toContain("still running");
  expect(await steps("two")).toEqual(["running", "to_do"]);
  await save({ "publish.release": null });
  await report("r1");
  expect(await steps("two")).toEqual(["done", "to_do"]);
  expect(await next()).toBe("builder execute digitalocean remove");
  await run("r2", "digitalocean");
  await save({ "publish.holding": null });
  await report("r2");
  expect(await next()).toBe("");
  expect(await status("two")).toBe("removing");

  endTurns();
  await stands("two", "ready");
  const { startedAt } = await removal("two");
  expect(
    (
      await call("two", "DELETE", "", {
        ignoredBlockers: [],
        removal: startedAt,
      })
    ).status,
  ).toBe(200);
  expect(store.state.projects).toEqual([]);
});

test("the conversation shows each step of a removal, and nowhere what the person approved", async () => {
  await projectWith("log", release("cloudflare", "https://secret.test"));
  await start("log");
  const command = await next();
  await run("r1", "cloudflare");
  await save({ "publish.release": null });
  await report("r1");
  endTurns();
  await stands("log", "ready");
  await cancel("log");
  const lines = (await messages("log")).filter((text) => text !== "Noted.");
  expect(lines.map((text) => text.split(": ").slice(1).join(": "))).toEqual([
    WORDING.removal.started,
    "Taking it down from Cloudflare",
    WORDING.removal.ready,
    WORDING.removal.cancelled,
  ]);
  expect(
    JSON.stringify([
      command,
      lines,
      sessionOf()
        .project.history()
        .filter(({ type }) => type === "note" || type === "removal"),
    ]),
  ).not.toContain("secret.test");
});

test("a removal starts only for exactly what the person was shown", async () => {
  await projectWith("changed", release("cloudflare"));
  const approved = await shownKeys("changed");
  await save(release("cloudflare", "https://moved.test"));
  const refused = await call("changed", "POST", "/removal", { approved });
  expect(refused.status).toBe(409);
  expect(refused.body).toMatchObject({
    code: "removal_changed",
    blockers: [{ statement: expect.stringContaining("https://moved.test") }],
  });
  expect(await status("changed")).toBe("none");
  expect(agreed("cloudflare")).toBe(false);
});

test("a second start and archiving are refused while the project is being removed", async () => {
  const record = await projectWith("busy", release("cloudflare"));
  const twice = await Promise.all([start("busy"), start("busy")]);
  expect(twice.map(({ status }) => status)).toEqual([200, 409]);
  const refused = await call("busy", "POST", "/archive");
  expect(refused.body).toMatchObject({ code: "removal_started" });
  expect(record.status).toBe("active");
});

test("a removal is not started while an agent works", async () => {
  await projectWith("working", release("cloudflare"));
  await run("r1", "presenter");
  expect((await start("working")).body).toMatchObject({ code: "work_running" });
});

test("a removal is not started, nor a project deleted, during the coordinator's own turn", async () => {
  await projectWith("talking", release("cloudflare"));
  const sent = await call("talking", "POST", "/messages", { content: "Hi" });
  expect(sent.status).toBe(202);
  expect(sessionOf().working()).toEqual([]);
  const remove = async () =>
    call("talking", "DELETE", "", {
      ignoredBlockers: await shownKeys("talking"),
    });
  expect((await start("talking")).body).toMatchObject({ code: "work_running" });
  expect((await remove()).body).toMatchObject({ code: "work_running" });

  endTurns();
  await until(async () => sessionOf().idle());
  expect((await remove()).status).toBe(200);
});

test("starting on an archived project restores it, unless what was shown changed", async () => {
  const record = await projectWith("old", release("cloudflare"));
  endTurns();
  await call("old", "POST", "/archive");
  const refused = await call("old", "POST", "/removal", { approved: ["no"] });
  expect(refused.body).toMatchObject({ code: "removal_changed" });
  expect(record.status).toBe("archived");
  expect((await start("old")).status).toBe(200);
  expect(record.status).toBe("active");
  expect(agreed("cloudflare")).toBe(true);
});

test.each([
  ["keeping the app", "take-down", { output: { agreed: null } }],
  [
    "agreeing to publish again",
    "confirm",
    { output: { go: true, plan: "publish-to-cloudflare" } },
  ],
])(
  "%s withdraws the removal's go-ahead until a new start",
  async (_name, action, answer) => {
    const id = `later-${action}`;
    await projectWith(id, release("cloudflare"));
    await start(id);
    await next();
    endTurns();
    await stands(id, "blocked");
    expect(agreed("cloudflare")).toBe(true);

    const { project } = sessionOf();
    const question = await project.ask({
      asked: {
        plugin: "publish",
        action,
        input: { plan: "publish-to-cloudflare" },
      },
    });
    await sessionOf().answer(question.id, answer);
    expect(agreed("cloudflare")).toBe(false);
    expect(await next()).toBe("");

    await stands(id, "blocked");
    expect((await start(id)).status).toBe(200);
    expect(agreed("cloudflare")).toBe(true);
  },
);

test("a step that failed is handed out again only after a new start", async () => {
  await projectWith("failed", release("cloudflare"));
  await start("failed");
  await next();
  await run("r1", "cloudflare");
  await failRun(sessionOf(), "r1", "agent", "again", "No such account.");
  expect(await next()).toBe("");
  endTurns();
  await stands("failed", "blocked");
  expect(await steps("failed")).toEqual(["failed"]);
  expect(await messages("failed")).toContain(
    `Builder note, not from the person: ${WORDING.removal.blocked(1)}`,
  );
  await start("failed");
  expect(await next()).toBe("builder execute cloudflare remove");
});

test("two asks at once never get the same step", async () => {
  await projectWith("asked-twice", BOTH);
  await start("asked-twice");
  expect(await Promise.all([next(), next()])).toEqual([
    "builder execute cloudflare remove",
    "builder execute digitalocean remove",
  ]);
});

test("one sign-in is asked at a time, after the steps that need none", async () => {
  await projectWith("sign-in", BOTH);
  await start("sign-in");
  expect(await next()).toBe("builder execute cloudflare remove");
  await execute("cloudflare");
  const { project } = sessionOf();
  const open = () =>
    project
      .openQuestions()
      .map(({ asked }) => ("plugin" in asked ? asked.plugin : undefined));
  expect(open()).toEqual(["cloudflare"]);
  expect(await next()).toContain("Wait");
  expect(await steps("sign-in")).toEqual(["needs_you", "to_do"]);

  // Nobody answers, so the removal is still under way once the coordinator has nothing to do.
  endTurns();
  await project.sync(true);
  await until(async () => !project.working());
  expect(await status("sign-in")).toBe("removing");

  const [question] = project.openQuestions();
  await sessionOf().answer(question?.id ?? "", { reply: "Not now." });
  expect(await next()).toBe("builder execute digitalocean remove");
  await execute("digitalocean");
  expect(open()).toEqual(["digitalocean"]);
});

test("a step that needs no sign-in is handed out before one that does", async () => {
  await projectWith("order", BOTH);
  credentials = new Set(["plugin.digitalocean"]);
  await start("order");
  expect(await next()).toBe("builder execute digitalocean remove");
});

test("a removal is cancelled while it runs, once it stopped, and without an open session", async () => {
  await projectWith("cancel", release("cloudflare"));
  await start("cancel");
  await next();
  await run("r1", "cloudflare");
  expect((await cancel("cancel")).status).toBe(200);
  expect(await status("cancel")).toBe("none");
  expect(agreed("cloudflare")).toBe(false);
  expect(sessionOf().run("r1").status).toBe("cancelled");
  expect(await next()).toBeUndefined();

  await start("cancel");
  await call("cancel", "POST", "/runs/coordinator/stop");
  expect(await status("cancel")).toBe("blocked");
  await projects.stop();
  mount();
  expect(await status("cancel")).toBe("blocked");
  expect((await cancel("cancel")).status).toBe(200);
  expect(await status("cancel")).toBe("none");
  await call("cancel", "GET", "/plan");
  expect(agreed("cloudflare")).toBe(false);
});

test("a server that stops during a step leaves the removal unfinished, and a new start finishes it", async () => {
  await projectWith("restart", BOTH);
  await start("restart");
  await next();
  await run("r1", "cloudflare");
  await projects.stop();
  mount();
  // Before anyone opens it, nothing is under way.
  expect(await status("restart")).toBe("blocked");
  expect(await steps("restart")).toEqual(["failed", "to_do"]);

  await call("restart", "GET", "/plan");
  expect(await status("restart")).toBe("removing");
  endTurns();
  await stands("restart", "blocked");
  expect(await steps("restart")).toEqual(["failed", "to_do"]);
  expect((await messages("restart")).at(-1)).toEndWith(
    WORDING.removal.blocked(2),
  );

  turnsEnd = false;
  expect((await start("restart")).status).toBe(200);
  expect(await steps("restart")).toEqual(["to_do", "to_do"]);
  expect(await next()).toBe("builder execute cloudflare remove");
  await run("r2", "cloudflare");
  await save({ "publish.release": null });
  await report("r2");
  expect(await next()).toBe("builder execute digitalocean remove");
  await run("r3", "digitalocean");
  await save({ "publish.holding": null });
  await report("r3");
  endTurns();
  await stands("restart", "ready");
  expect(await steps("restart")).toEqual(["done", "done"]);
  const { startedAt } = await removal("restart");
  const deletion = { ignoredBlockers: [], removal: startedAt };
  expect((await call("restart", "DELETE", "", deletion)).status).toBe(200);
});

test("a one-click delete after a cancel in another window deletes nothing", async () => {
  const record = await projectWith("two-windows", release("cloudflare"));
  await start("two-windows");
  await save({ "publish.release": null });
  endTurns();
  await stands("two-windows", "ready");
  const { startedAt } = await removal("two-windows");
  await cancel("two-windows");
  const refused = await call("two-windows", "DELETE", "", {
    ignoredBlockers: [],
    removal: startedAt,
  });
  expect(refused.body).toMatchObject({ code: "removal_changed", blockers: [] });
  expect(store.state.projects).toContain(record);
});

test("what the person says in a plugin's tab moves a stopped removal to ready and back", async () => {
  await projectWith("tab", release("cloudflare"));
  endTurns();
  await start("tab");
  await stands("tab", "blocked");
  await actOn("tab", "publish", "gone", { what: "release" });
  await stands("tab", "ready");
  await save(release("cloudflare"));
  await stands("tab", "blocked");
  await until(
    async () =>
      (await messages("tab")).at(-1)?.endsWith(WORDING.removal.blocked(1)) ===
      true,
  );
});

test("a started removal shows in the list, and its statements only to who may change the project", async () => {
  await projectWith("listed", release("cloudflare"));
  await start("listed");
  const { startedAt } = await removal("listed");
  const response = await router.fetch(
    new Request(`http://localhost/api/tenants/${TENANT}/projects`),
  );
  const [summary] = ProjectSummaryList.assert(await response.json()).projects;
  expect(summary?.removal).toEqual({
    status: "removing",
    startedAt: startedAt ?? "",
  });
  spies.push(spyOn(authModule, "mayChange").mockReturnValue(false));
  expect(await removal("listed")).toMatchObject({
    status: "removing",
    blockers: [],
    approved: [],
  });
});

test("the statement for a server says what happens to what people entered", async () => {
  await projectWith("entered", holding("digitalocean"));
  const { catalog } = sessionOf();
  const action = catalog.action("digitalocean", "remove");
  const entered =
    action?.kind === "director" ? action.removes?.entered : undefined;
  expect(entered).toBeDefined();
  expect((await removal("entered")).blockers[0]?.statement).toContain(
    entered ?? "",
  );
});
