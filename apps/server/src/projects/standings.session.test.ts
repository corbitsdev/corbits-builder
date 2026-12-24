import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCore } from "../core/runtime.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { Store } from "../db/store.ts";
import { Projects } from "./projects.ts";
import { openTestSession } from "./session-mbt-harness.ts";
import { question, record } from "./standings.fixtures.ts";
import { Standings } from "./standings.ts";

let forwarder: Forwarder;
let dataDirectory: string;

beforeAll(async () => {
  await migrate();
  dataDirectory = await mkdtemp(join(tmpdir(), "builder-standings-"));
  forwarder = new Forwarder({
    resolve: async () => undefined,
    has: () => false,
    runKey: async () => "",
    bindRunKey: async () => ({ publicKey: "", state: "issued" }),
    forgetRunKey: async () => {},
  });
});

afterAll(async () => {
  forwarder.stop();
  await rm(dataDirectory, { recursive: true, force: true });
});

/** A real session whose model answers after `delayMs`, and every standing it passed through. */
async function followed(projectId: string, delayMs: number) {
  const opened = await openTestSession({
    projectId,
    dataDirectory,
    forwarder,
    delayMs,
  });
  const standings = new Standings(
    () => [],
    () => Promise.resolve(undefined),
  );
  const states: string[] = [];
  standings.subscribe(() => {
    const state = standings.of("t")[0]?.state ?? "none";
    if (states.at(-1) !== state) states.push(state);
  });
  standings.opened(record(projectId, "Shop"), opened.session);
  return { ...opened, states, standings };
}

test("a real session that answers ends as done", async () => {
  const { session, states, standings } = await followed(
    "standings-answered",
    150,
  );
  await session.tell("hello");
  await Bun.sleep(600);
  expect(standings.of("t")[0]?.text).toBe("ok");
  await session.close();
  expect(states).toEqual(["working", "done"]);
});

test("a real session the person stops does not end as done", async () => {
  const { session, states, nextSend } = await followed(
    "standings-stopped",
    2000,
  );
  const sent = nextSend();
  await session.tell("hello");
  await sent;
  await Bun.sleep(100);
  await session.stop();
  await Bun.sleep(200);
  await session.close();
  expect(states).toEqual(["working", "none"]);
});

test("a project that asked before a restart is in the feed after it, unopened", async () => {
  const tenantId = "t-restart";
  const folder = await mkdtemp(join(tmpdir(), "builder-restart-"));
  try {
    // Before the restart: one project asks, one has its answer.
    const before = openCore({ dataDirectory: folder });
    const options = { dataDirectory: folder, forwarder, core: before };
    const asks = await openTestSession({ ...options, projectId: "asks" });
    await asks.session.project.ask(
      question("Which colour?", [{ label: "Red", description: "Warm" }]),
    );
    const idle = await openTestSession({ ...options, projectId: "idle" });
    await idle.session.tell("hello");
    await Bun.sleep(300);
    await asks.session.close();
    await idle.session.close();
    await before.close();

    // After it: the server over the same folder, with nothing opened.
    const store = await Store.open();
    store.state.projects.push(
      record("asks", "Shop", tenantId),
      record("idle", "Blog", tenantId),
    );
    const settings = { pluginAccess: () => ({ preferences: () => ({}) }) };
    const projects = new Projects(store, settings as never, folder, forwarder);
    try {
      expect(projects.standings.of(tenantId)).toEqual([]);
      await projects.standings.pickedUp(tenantId);
      expect(projects.standings.of(tenantId)).toEqual([
        {
          projectId: "asks",
          title: "Shop",
          state: "question",
          text: "Which colour?",
          // What a place needs to take the answer by itself, read back from the log as well.
          choice: {
            questionId: expect.any(String) as string,
            promptId: "p1",
            options: [{ label: "Red", description: "Warm" }],
          },
        },
      ]);
    } finally {
      await projects.stop();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
