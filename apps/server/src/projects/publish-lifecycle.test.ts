import { afterAll, afterEach, beforeAll, expect, spyOn, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { moduleFold } from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import * as authModule from "../auth/auth.ts";
import { Router } from "../auth/router.ts";
import { classifyCoreEvent, projectCoreEvents } from "../core/project-log.ts";
import { activeTurnOriginsOf, builderModule } from "../core/project-module.ts";
import { openCore, type Core } from "../core/runtime.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { Store } from "../db/store.ts";
import { projectRead, shownScreens } from "../plugins/screens.ts";
import { completeRun, failRun } from "./agent-output.ts";
import { clearInputsCache } from "./inputs.ts";
import { wakingUnhandled } from "./project.ts";
import { conversationStatusOf } from "./project-routes-helpers.ts";
import { Projects } from "./projects.ts";
import { Session } from "./session.ts";
import { openTestSession } from "./session-mbt-harness.ts";

const Shown = type({ state: { state: "string" }, takeDown: "boolean" });
const PLAN = "publish-to-cloudflare";
const ASK = [{ plugin: "publish", action: "ask" }];
const CHOOSE = [{ plugin: "publish", action: "choose" }];
const V1 = '{"files":{"index.html":"<h1>v1</h1>"}}';
const V2 = '{"files":{"index.html":"<h1>v2</h1>"}}';
const OK = { reply: "Done.", wrote: [], presents: null };
const GO = { output: { go: true, plan: PLAN } };
const yes = (k: string) => ({ answers: { [k]: ["Yes"] } });
const CF = { plugin: "cloudflare", action: "publish", input: {} };
const STEP = { id: "s1", title: "Deploy", plan: PLAN, ...CF };
const REL = { target: "cloudflare", url: "https://a.test" };
const Q_OPT = {
  options: [{ label: "Yes", description: "" }],
  multiple: false,
  custom: true,
};
const cleanups: (() => Promise<void>)[] = [];
let forwarder: Forwarder;

beforeAll(async () => {
  await migrate();
  forwarder = new Forwarder({
    resolve: async () => undefined,
    has: () => false,
    runKey: async () => "",
    bindRunKey: async () => ({ publicKey: "", state: "issued" }),
    forgetRunKey: async () => {},
  });
});
afterEach(async () => {
  for (const fn of cleanups.splice(0).reverse()) await fn();
});
afterAll(() => {
  forwarder?.stop();
});

function tabInfo(s: Session) {
  const hit = shownScreens(s, projectRead(s, s.planSteps())).find(
    (x) => x.plugin === "publish" && x.action === "published",
  );
  const p = hit && Shown(hit.state);
  return p && !(p instanceof type.errors) ? p : undefined;
}
const tab = (s: Session) => tabInfo(s)?.state.state;
const fileApp = (s: Session, content: string) =>
  s.project.file({ kind: "app", title: "App", content });
const rec = (s: Session, values: Record<string, unknown>) =>
  s.project.record({ type: "values.saved", values });
const saveRel = (s: Session, version: number, at = new Date().toISOString()) =>
  rec(s, { "publish.release": { ...REL, version, at } });
const savePlan = (s: Session) =>
  s.project.record({
    type: "plan.saved",
    plan: { updatedAt: new Date().toISOString(), steps: [STEP] },
  });
function run(s: Session, runId: string, plugin: string, action: string) {
  const role = plugin === "coder" ? "coder" : "publisher";
  return s.project.record({
    type: "run.started",
    run: { runId, plugin, action, workflow: plugin, role },
  });
}
async function tmpDir(prefix: string) {
  const dir = await mkdtemp(join(tmpdir(), prefix));
  cleanups.push(async () => {
    clearInputsCache(dir);
    await rm(dir, { recursive: true, force: true });
  });
  return dir;
}
function screen(
  s: Session,
  action: "choose" | "confirm" | "take-down",
  resume?: { mode: "rerun"; call: Record<string, unknown> },
) {
  const input = action === "choose" ? {} : { plan: PLAN };
  return s.project.ask({
    asked: { plugin: "publish", action, input },
    ...(resume ? { resume } : {}),
  });
}
const chat = (s: Session, id: string) =>
  s.project.ask({
    asked: { questions: [{ id, header: id, question: id, ...Q_OPT }] },
  });

type Ans = Parameters<Session["answer"]>[1];
type Opts = {
  dir?: string;
  core?: Core;
  workStanding?: Parameters<typeof openTestSession>[0]["workStanding"];
  delayMs?: number;
  fileApp?: boolean;
};
type Ctx = Awaited<ReturnType<typeof open>>;
async function open(id: string, opts: Opts = {}) {
  const dir = opts.dir ?? (await tmpDir(`b-${id}-`));
  const { session: s, nextSend } = await openTestSession({
    projectId: id,
    dataDirectory: dir,
    forwarder,
    core: opts.core,
    workStanding: opts.workStanding,
    delayMs: opts.delayMs ?? 120,
  });
  cleanups.push(() => s.close());
  if (opts.fileApp !== false) await fileApp(s, V1);
  const settle = async () => {
    await s.core.waitIdle(s.project.coreRunId);
    await s.project.sync(true);
    return tab(s);
  };
  const enter = async (fn: () => Promise<unknown>) => {
    const t = nextSend();
    await fn();
    await t;
  };
  return { s, settle, enter };
}
const tell = (c: Ctx, msg: string) => c.enter(() => c.s.tell(msg));
async function ans(c: Ctx, id: string, g: Ans) {
  await c.enter(() => c.s.answer(id, g));
  return tab(c.s);
}
const done = (c: Ctx, id: string, err?: string) =>
  c.enter(() =>
    err
      ? failRun(c.s, id, "cf", "again", err)
      : completeRun(c.s, c.s.run(id), "cf", "again", OK),
  );
async function ask(c: Ctx, kind: "publish" | "takeDown" = "publish") {
  const read = projectRead(c.s, c.s.planSteps(), undefined, "publish");
  const out = c.s.catalog.intents
    .find((x) => x.plugin === "publish" && x.action === "ask")!
    .definition.run(read, { for: kind });
  return c.enter(async () => {
    if (out.saves[0])
      await rec(c.s, { [out.saves[0].name]: out.saves[0].value });
    await c.s.withHandoff(ASK, () => c.s.note(out.note!, true, ASK));
  });
}
async function pressPublish(c: Ctx) {
  await ask(c);
  expect(tab(c.s)).toBe("publishing");
}
async function deployCycle(c: Ctx, id: string, v: number) {
  const q = await screen(c.s, "confirm");
  expect(await c.settle()).toBe("needsYou");
  expect(await ans(c, q.id, GO)).toBe("publishing");
  await run(c.s, id, "cloudflare", "publish");
  expect(await c.settle()).toBe("publishing");
  let atEnd: string | undefined;
  const off = c.s.project.subscribe((h) => {
    if ("run" in h && h.run.type === "records.changed") atEnd = tab(c.s);
  });
  await done(c, id);
  off();
  expect([atEnd, tab(c.s)]).toEqual(["publishing", "publishing"]);
  await saveRel(c.s, v);
  expect(await c.settle()).toBe("published");
}

test("first publish, publish again v1, and v2 changes stay publishing", async () => {
  const c = await open("p-v1-v2");
  expect(tab(c.s)).toBe("unpublished");
  await pressPublish(c);
  const cQ = await screen(c.s, "choose");
  expect(await c.settle()).toBe("needsYou");
  const seen: (string | undefined)[] = [];
  const off = c.s.project.subscribe((e) => {
    if ("kept" in e && e.kept.type === "answer")
      seen.push(tab(c.s), conversationStatusOf(c.s));
  });
  expect(await ans(c, cQ.id, { output: { plan: PLAN } })).toBe("publishing");
  off();
  expect(seen).toEqual(["publishing", "working"]);
  await savePlan(c.s);
  await deployCycle(c, "r1", 1);
  await pressPublish(c);
  await deployCycle(c, "r1b", 1);
  await fileApp(c.s, V2);
  expect(tab(c.s)).toBe("changes");
  await pressPublish(c);
  await deployCycle(c, "r2", 2);
});

test("chat publish, coder change, chat question, cancel, and failed retry", async () => {
  const c = await open("p-chat");
  await tell(c, "Blue header.");
  await run(c.s, "c1", "coder", "change");
  expect(await c.settle()).toBe("unpublished");
  await done(c, "c1");
  expect(await c.settle()).toBe("unpublished");
  await ask(c);
  await run(c.s, "c2", "coder", "change");
  expect(await c.settle()).toBe("publishing");
  expect(c.s.project.working()).toBe(false);
  await done(c, "c2");
  expect(tab(c.s)).toBe("publishing");
  expect(await c.settle()).toBe("unpublished");
  await ask(c);
  const q = await chat(c.s, "domain");
  expect(await c.settle()).toBe("unpublished");
  expect(c.s.project.activeWorkOrigins()).toEqual([]);
  expect(await ans(c, q.id, yes("domain"))).toBe("publishing");
  await c.settle();
  await ask(c);
  const cQ = await screen(c.s, "confirm");
  expect(await c.settle()).toBe("needsYou");
  expect(await ans(c, cQ.id, { reply: "Never mind." })).toBe("unpublished");
  await c.settle();
  await tell(c, "Publish to Cloudflare.");
  expect(tab(c.s)).toBe("unpublished");
  await savePlan(c.s);
  await deployCycle(c, "cf-chat", 1);
  await run(c.s, "fail", "cloudflare", "publish");
  await done(c, "fail", "Build error");
  expect(tab(c.s)).toBe("publishing");
  const r1 = await chat(c.s, "retry");
  expect(await c.settle()).toBe("failed");
  expect(await ans(c, r1.id, yes("retry"))).toBe("publishing");
  const r2 = await chat(c.s, "retry");
  expect(await c.settle()).toBe("failed");
  expect(await ans(c, r2.id, { reply: "Never mind." })).toBe("failed");
  expect(await c.settle()).toBe("failed");
});

test("stop clears turn, handoff, and skips waking note in resumeQuestionAnswer", async () => {
  const gate = Promise.withResolvers<{ admitted: true }>();
  const entered = Promise.withResolvers<void>();
  cleanups.push(async () => gate.resolve({ admitted: true }));
  const c = await open("p-stop", {
    delayMs: 1500,
    workStanding: () => {
      entered.resolve();
      return gate.promise;
    },
  });
  await ask(c);
  await c.s.stop();
  expect([c.s.project.working(), tab(c.s)]).toEqual([false, "unpublished"]);
  const hGate = Promise.withResolvers<void>();
  const handoff = c.s.withHandoff(CHOOSE, () => hGate.promise);
  expect(tab(c.s)).toBe("publishing");
  await c.s.stop();
  expect(tab(c.s)).toBe("unpublished");
  hGate.resolve();
  await handoff;
  await savePlan(c.s);
  const q = await screen(c.s, "confirm", {
    mode: "rerun",
    call: { ...CF, step: "s1" },
  });
  const notes = () => c.s.project.history().filter((e) => e.type === "note");
  const before = notes().length;
  const ansP = c.s.answer(q.id, GO);
  await entered.promise;
  await c.s.stop();
  gate.resolve({ admitted: true });
  await ansP;
  expect(notes()).toHaveLength(before);
  expect(c.s.project.activeWorkOrigins()).toEqual([]);
  expect([tab(c.s), conversationStatusOf(c.s)]).toEqual(["stalled", "idle"]);
  expect(c.s.project.working()).toBe(false);
});

test("note without expectedEpoch and answer started during stop wait for stop and wake", async () => {
  const c = await open("p-note-during-stop", { delayMs: 80 });
  const notes = () => c.s.project.history().filter((e) => e.type === "note");

  await tell(c, "Working before stop.");
  const stop1 = c.s.stop();
  expect(c.s.isStopping).toBe(true);
  const noteCountBefore = notes().length;
  await Promise.all([stop1, ask(c)]);
  expect(notes()).toHaveLength(noteCountBefore + 1);
  expect(tab(c.s)).toBe("publishing");

  const q = await screen(c.s, "choose");
  expect(await c.settle()).toBe("needsYou");
  await tell(c, "Another turn before stop.");
  const stop2 = c.s.stop();
  expect(c.s.isStopping).toBe(true);
  const countBeforeAnswer = notes().length;
  const [, answerTab] = await Promise.all([
    stop2,
    ans(c, q.id, { output: { plan: PLAN } }),
  ]);
  expect(notes()).toHaveLength(countBeforeAnswer + 1);
  expect(answerTab).toBe("publishing");
  expect(await c.settle()).toBe("unpublished");
});

test("take down handles keep, removal, failure, and stalled chat", async () => {
  const c = await open("p-td");
  const at = new Date().toISOString();
  const td = async (agreed: { target: string; release: string } | null) => {
    await ask(c, "takeDown");
    expect(tab(c.s)).toBe("takingDown");
    const q = await screen(c.s, "take-down");
    expect(await c.settle()).toBe("needsYou");
    await ans(c, q.id, { output: { agreed } });
  };
  await rec(c.s, { "publish.plan": PLAN });
  await saveRel(c.s, 1, at);
  await td(null);
  expect(await c.settle()).toBe("published");
  await td({ target: "cloudflare", release: at });
  expect(tab(c.s)).toBe("takingDown");
  await run(c.s, "rem", "cloudflare", "remove");
  expect(await c.settle()).toBe("takingDown");
  await done(c, "rem");
  expect(tab(c.s)).toBe("takingDown");
  await rec(c.s, { "publish.release": null });
  expect(await c.settle()).toBe("unpublished");
  await saveRel(c.s, 1);
  await run(c.s, "rem-f", "cloudflare", "remove");
  await done(c, "rem-f", "API error");
  expect(await c.settle()).toBe("takeDownFailed");
  await savePlan(c.s);
  await rec(c.s, { "publish.release": null });
  expect(tab(c.s)).toBe("stalled");
  await tell(c, "How does it work?");
  expect(tab(c.s)).toBe("stalled");
  expect(await c.settle()).toBe("stalled");
});

test("SQLite restart preserves origins and plan.changed emits", async () => {
  const dir = await tmpDir("b-restart-");
  const dbPath = join(dir, "core.db");
  const core1 = openCore({ dbPath });
  const first = await open("p-rst", { dir, core: core1, delayMs: 1500 });
  const events: (string | undefined)[] = [];
  const off = first.s.project.subscribe((e) => {
    if ("run" in e && e.run.type === "plan.changed") events.push(tab(first.s));
  });
  await first.enter(() => first.s.note("Choose.", true, CHOOSE));
  expect(first.s.project.activeWorkOrigins()).toEqual(CHOOSE);
  expect(events).toContain("publishing");
  off();
  await first.s.close();
  await core1.close();
  const core2 = openCore({ dbPath });
  cleanups.push(() => core2.close());
  const second = await open("p-rst", { dir, core: core2, fileApp: false });
  await second.s.project.sync(true);
  expect(second.s.project.activeWorkOrigins()).toEqual(CHOOSE);
  expect(await second.settle()).toBe("unpublished");
  expect(second.s.project.activeWorkOrigins()).toEqual([]);
});

async function mountRoute(id: string, title: string, delayMs: number) {
  const dir = await tmpDir(`b-${id}-`);
  const c = await open(id, { dir, delayMs });
  const store = await Store.open();
  store.state.projects.push({
    projectId: id,
    tenantId: "t-test",
    title,
    status: "active",
    shippedAt: null,
    profile: "default",
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  });
  const settings = {
    profileFor: () => "default",
    modelFor: async () => c.s.model,
    pluginSettings: () => ({}),
    pluginAccess: () => c.s.options.access,
  };
  const projects = new Projects(store, settings as never, dir, forwarder);
  const router = new Router();
  projects.mount(router);
  const openSpy = spyOn(Session, "open").mockResolvedValue(c.s);
  const changeSpy = spyOn(
    authModule,
    "requireWorkspaceChange",
  ).mockImplementation(() => {});
  const mayChangeSpy = spyOn(authModule, "mayChange").mockReturnValue(true);
  const personSpy = spyOn(authModule, "personOf").mockReturnValue(undefined);
  cleanups.push(async () => {
    personSpy.mockRestore();
    mayChangeSpy.mockRestore();
    changeSpy.mockRestore();
    openSpy.mockRestore();
    await projects.stop();
  });
  const baseUrl = `http://localhost/api/tenants/t-test/projects/${id}`;
  return { c, router, baseUrl };
}

test("stop race #1: plugin action route aborts on mid-flight stop and waits for active stop", async () => {
  const { c, router, baseUrl } = await mountRoute(
    "p-stop-route",
    "Stop route",
    120,
  );
  const url = `${baseUrl}/plugins/publish/actions/ask`;
  const notes = () => c.s.project.history().filter((e) => e.type === "note");

  // 1. Stop starts and finishes while POST /plugins/publish/actions/ask awaits request body.
  const bodyEntered = Promise.withResolvers<void>();
  const bodyRelease = Promise.withResolvers<void>();
  const body = new ReadableStream<Uint8Array>(
    {
      async pull(controller) {
        bodyEntered.resolve();
        await bodyRelease.promise;
        controller.enqueue(
          new TextEncoder().encode(
            JSON.stringify({ input: { for: "publish" } }),
          ),
        );
        controller.close();
      },
    },
    { highWaterMark: 0 },
  );
  const beforeNotes = notes().length;
  const inflight = router.fetch(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body,
    }),
  );
  await bodyEntered.promise;
  await c.s.stop();
  bodyRelease.resolve();
  const res1 = await inflight;
  expect(res1.status).toBe(200);
  expect(notes()).toHaveLength(beforeNotes);
  expect(c.s.project.data.values["publish.asked"]).toBeUndefined();
  expect(c.s.project.activeWorkOrigins()).toEqual([]);
  expect([tab(c.s), c.s.project.working()]).toEqual(["unpublished", false]);

  // 1b. Stop starts and finishes while POST /plugins/publish/actions/ask awaits values.saved.
  const saveEntered = Promise.withResolvers<void>();
  const saveRelease = Promise.withResolvers<void>();
  const realRecord = c.s.project.record.bind(c.s.project);
  const recordSpy = spyOn(c.s.project, "record").mockImplementation(
    async (change) => {
      if (change.type === "values.saved") {
        saveEntered.resolve();
        await saveRelease.promise;
      }
      return realRecord(change);
    },
  );
  const beforeSaveStopNotes = notes().length;
  const inflightSave = router.fetch(
    new Request(url, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ input: { for: "publish" } }),
    }),
  );
  await saveEntered.promise;
  await c.s.stop();
  saveRelease.resolve();
  const res1b = await inflightSave;
  recordSpy.mockRestore();
  expect(res1b.status).toBe(200);
  expect(notes()).toHaveLength(beforeSaveStopNotes);
  expect(c.s.project.activeWorkOrigins()).toEqual([]);
  expect([tab(c.s), c.s.project.working()]).toEqual(["unpublished", false]);

  // 2. Action started while stop() is already active waits for stop() and wakes cleanly.
  await tell(c, "Working before stop.");
  const stopping = c.s.stop();
  expect(c.s.isStopping).toBe(true);
  const beforePostStop = notes().length;
  let res2: Response | undefined;
  await Promise.all([
    stopping,
    c.enter(async () => {
      res2 = await router.fetch(
        new Request(url, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ input: { for: "publish" } }),
        }),
      );
    }),
  ]);
  expect(res2?.status).toBe(200);
  expect(notes()).toHaveLength(beforePostStop + 1);
  expect(tab(c.s)).toBe("publishing");
  expect(await c.settle()).toBe("unpublished");
});

test("stop race #2: stop completing during validateShownArtifacts aborts answer without mutating or waking", async () => {
  const { c, router, baseUrl } = await mountRoute(
    "p-stop-validate",
    "Stop validate",
    200,
  );
  const option = await c.s.project.file({
    kind: "design_option",
    title: "Clean option",
    content: "<html><body>Option</body></html>",
  });
  const q = await c.s.project.ask({
    asked: { plugin: "designer", action: "review", input: {} },
  });
  let entered = Promise.withResolvers<void>();
  let release = Promise.withResolvers<void>();
  const realContent = c.s.project.content.bind(c.s.project);
  const contentSpy = spyOn(c.s.project, "content").mockImplementation(
    async (...args) => {
      entered.resolve();
      await release.promise;
      return realContent(...args);
    },
  );
  cleanups.push(async () => {
    release.resolve();
    contentSpy.mockRestore();
  });

  const answer = {
    output: {
      decision: "approved",
      option: option.artifactId,
      version: option.version,
    },
  };
  const notes = () => c.s.project.history().filter((e) => e.type === "note");
  const beforeNotes = notes().length;
  const ansP = c.s.answer(q.id, answer);
  await entered.promise;
  await c.s.stop();
  release.resolve();
  expect(await ansP).toBe(false);

  // Through POST /answers, the same abort surfaces HTTP 409 session_stopping instead of 200.
  entered = Promise.withResolvers<void>();
  release = Promise.withResolvers<void>();
  const routeP = router.fetch(
    new Request(`${baseUrl}/answers`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ questionId: q.id, answer }),
    }),
  );
  await entered.promise;
  await c.s.stop();
  release.resolve();
  const res = await routeP;
  expect(res.status).toBe(409);
  expect(await res.json()).toMatchObject({ code: "session_stopping" });

  expect(c.s.project.openQuestions().some((openQ) => openQ.id === q.id)).toBe(
    true,
  );
  expect(c.s.project.artifact("design")).toBeUndefined();
  expect(notes()).toHaveLength(beforeNotes);
  expect(c.s.project.activeWorkOrigins()).toEqual([]);
  expect([c.s.project.working(), conversationStatusOf(c.s)]).toEqual([
    false,
    "question",
  ]);
});

test("orphaned child race: stop completing while execute() awaits workStanding launches no child run", async () => {
  const enteredExecute = Promise.withResolvers<void>();
  const releaseExecute = Promise.withResolvers<void>();
  cleanups.push(async () => releaseExecute.resolve());
  let standingCalls = 0;
  const c = await open("p-stop-orphan", {
    delayMs: 500,
    workStanding: async () => {
      standingCalls += 1;
      // Call 1 is inside executePause; call 2 is inside execute() right before adapter.start / spawn.
      if (standingCalls === 2) {
        enteredExecute.resolve();
        await releaseExecute.promise;
      }
      return { admitted: true };
    },
  });
  await savePlan(c.s);
  await rec(c.s, { "publish.plan": PLAN });
  const q = await screen(c.s, "confirm", {
    mode: "rerun",
    call: { ...CF, step: "s1" },
  });
  const notes = () => c.s.project.history().filter((e) => e.type === "note");
  const beforeNotes = notes().length;

  const ansP = c.s.answer(q.id, GO);
  await enteredExecute.promise;
  await c.s.stop();
  releaseExecute.resolve();
  await ansP;

  expect(standingCalls).toBe(2);
  expect(c.s.project.data.runs).toHaveLength(0);
  expect(c.s.live.size).toBe(0);
  expect(notes()).toHaveLength(beforeNotes);
  expect(c.s.project.activeWorkOrigins()).toEqual([]);
  expect([c.s.project.working(), conversationStatusOf(c.s)]).toEqual([
    false,
    "idle",
  ]);
});

test("stale deploy-report origin after v2 save shows changes with take-down, and retry publish works after takeDownFailed", async () => {
  const c = await open("p-stale-and-tdf");
  await savePlan(c.s);
  await rec(c.s, { "publish.plan": PLAN });

  // Deploy v1, record release during active deploy-report turn, then file v2 before turn settles.
  await pressPublish(c);
  const q = await screen(c.s, "confirm");
  expect(await c.settle()).toBe("needsYou");
  expect(await ans(c, q.id, GO)).toBe("publishing");
  await run(c.s, "r1", "cloudflare", "publish");
  expect(await c.settle()).toBe("publishing");
  await done(c, "r1");
  expect(tab(c.s)).toBe("publishing");
  await saveRel(c.s, 1);
  expect([tabInfo(c.s)?.state.state, tabInfo(c.s)?.takeDown]).toEqual([
    "published",
    true,
  ]);
  await fileApp(c.s, V2);
  expect(
    c.s.project
      .activeWorkOrigins()
      .some((o) => o.plugin === "cloudflare" && o.action === "publish"),
  ).toBe(true);
  expect([tabInfo(c.s)?.state.state, tabInfo(c.s)?.takeDown]).toEqual([
    "changes",
    true,
  ]);
  expect(await c.settle()).toBe("changes");

  // Failed take-down followed by pressing Publish must show publishing immediately.
  await run(c.s, "rem-fail", "cloudflare", "remove");
  await done(c, "rem-fail", "API error");
  expect(await c.settle()).toBe("takeDownFailed");
  await pressPublish(c);
  expect(tab(c.s)).toBe("publishing");
  expect(await c.settle()).toBe("takeDownFailed");
});

test("no-flash gap #1: waking noteRecorded holds origins and publishing before userTurnRecorded commits", async () => {
  const c = await open("p-note-before-turn", { delayMs: 80 });
  await pressPublish(c);
  const allEvents = await c.s.core.runtime.open(c.s.project.coreRunId).log();
  const noteIdx = allEvents.findLastIndex(
    (event) => event.kind === "input.builder:noteRecorded",
  );
  const turnIdx = allEvents.findLastIndex(
    (event) => event.kind === "builder:userTurnRecorded",
  );
  expect(noteIdx).toBeGreaterThan(-1);
  expect(turnIdx).toBeGreaterThan(noteIdx);

  const beforeTurn = allEvents.slice(0, noteIdx + 1);
  const withTurn = allEvents.slice(0, turnIdx + 1);
  const fold = moduleFold([builderModule]);

  const kernelBefore = fold.fold(beforeTurn);
  const stateBefore = builderModule.read(kernelBefore);
  expect(activeTurnOriginsOf(stateBefore, kernelBefore)).toEqual(ASK);
  expect(classifyCoreEvent(allEvents[noteIdx]!)?.kind).toBe("waking");

  const logBefore = projectCoreEvents(beforeTurn);
  expect(wakingUnhandled(logBefore)).toHaveLength(1);
  expect(logBefore.filter((event) => event.type === "note")).toHaveLength(1);

  // Sync the live project to the exact pre-userTurnRecorded prefix with no active handoff.
  expect(c.s.project.hasActiveHandoff()).toBe(false);
  const run = c.s.core.runtime.open(c.s.project.coreRunId);
  const eventsSpy = spyOn(c.s.core.runtime, "open").mockReturnValueOnce({
    ...run,
    log: async () => beforeTurn,
  });
  await c.s.project.sync(false);
  eventsSpy.mockRestore();
  expect(c.s.project.working()).toBe(true);
  expect(c.s.project.activeWorkOrigins()).toEqual(ASK);
  expect(tab(c.s)).toBe("publishing");

  // Once userTurnRecorded lands, the note is not duplicated and origins remain deduplicated.
  const kernelWithTurn = fold.fold(withTurn);
  const stateWithTurn = builderModule.read(kernelWithTurn);
  expect(activeTurnOriginsOf(stateWithTurn, kernelWithTurn)).toEqual(ASK);
  const logWithTurn = projectCoreEvents(withTurn);
  expect(wakingUnhandled(logWithTurn)).toHaveLength(1);
  expect(logWithTurn.filter((event) => event.type === "note")).toHaveLength(1);

  expect(await c.settle()).toBe("unpublished");
  expect(c.s.project.activeWorkOrigins()).toEqual([]);
  expect(c.s.project.working()).toBe(false);
});

test("no-flash gap #2: POST /plugins/publish/actions/ask never emits unpublished on beginHandoff or publishing on takeDown", async () => {
  const { c, router, baseUrl } = await mountRoute(
    "p-ask-no-flash",
    "Ask no flash",
    80,
  );
  const url = `${baseUrl}/plugins/publish/actions/ask`;

  const publishPlanStates: (string | undefined)[] = [];
  const offPublish = c.s.project.subscribe((heard) => {
    if ("run" in heard && heard.run.type === "plan.changed") {
      publishPlanStates.push(tab(c.s));
    }
  });
  await c.enter(async () => {
    const res = await router.fetch(
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: { for: "publish" } }),
      }),
    );
    expect(res.status).toBe(200);
  });
  offPublish();
  expect(publishPlanStates.length).toBeGreaterThan(0);
  expect(publishPlanStates).not.toContain("unpublished");
  expect(publishPlanStates.every((state) => state === "publishing")).toBe(true);
  expect(await c.settle()).toBe("unpublished");

  // After a release is recorded, clicking Take down must go straight to takingDown without flashing publishing.
  await rec(c.s, { "publish.plan": PLAN });
  await saveRel(c.s, 1);
  expect(tab(c.s)).toBe("published");

  const takeDownPlanStates: (string | undefined)[] = [];
  const offTakeDown = c.s.project.subscribe((heard) => {
    if ("run" in heard && heard.run.type === "plan.changed") {
      takeDownPlanStates.push(tab(c.s));
    }
  });
  await c.enter(async () => {
    const res = await router.fetch(
      new Request(url, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ input: { for: "takeDown" } }),
      }),
    );
    expect(res.status).toBe(200);
  });
  offTakeDown();
  expect(takeDownPlanStates.length).toBeGreaterThan(0);
  expect(takeDownPlanStates).not.toContain("publishing");
  expect(takeDownPlanStates).not.toContain("unpublished");
  expect(takeDownPlanStates.every((state) => state === "takingDown")).toBe(
    true,
  );
  expect(await c.settle()).toBe("published");
});
