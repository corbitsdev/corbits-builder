import type { ProjectStanding } from "@corbits-builder/schemas/notifications";
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { openCore } from "../core/runtime.ts";
import { Forwarder } from "../credentials/forward.ts";
import { migrate } from "../db/db.ts";
import { Store, type ProjectRecord } from "../db/store.ts";
import { Projects } from "./projects.ts";
import { openTestSession } from "./session-mbt-harness.ts";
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

const record = (
  projectId: string,
  tenantId: string,
  title: string,
): ProjectRecord => ({
  projectId,
  tenantId,
  title,
  status: "active",
  shippedAt: null,
  profile: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

/** A real session whose model answers after `delayMs`, and every standing it passed through. */
async function followed(projectId: string, delayMs: number) {
  const opened = await openTestSession({
    projectId,
    dataDirectory,
    forwarder,
    delayMs,
  });
  const standings = new Standings();
  const states: string[] = [];
  standings.subscribe(() => {
    const state = standings.of("t")[0]?.state ?? "none";
    if (states.at(-1) !== state) states.push(state);
  });
  standings.opened(record(projectId, "t", "Shop"), opened.session);
  return { ...opened, states };
}

test("a real session that answers ends as done", async () => {
  const { session, states } = await followed("standings-answered", 150);
  await session.tell("hello");
  await Bun.sleep(600);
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
    await asks.session.project.ask({
      asked: {
        questions: [
          {
            id: "colour",
            header: "Colour",
            question: "Which colour?",
            options: [{ label: "Red", description: "Warm" }],
            multiple: false,
            custom: true,
          },
        ],
      },
    });
    const idle = await openTestSession({ ...options, projectId: "idle" });
    await idle.session.tell("hello");
    await Bun.sleep(300);
    await asks.session.close();
    await idle.session.close();
    await before.close();

    // After it: the server over the same folder, with nothing opened.
    const store = await Store.open();
    store.state.projects.push(
      record("asks", tenantId, "Shop"),
      record("idle", tenantId, "Blog"),
    );
    const settings = { pluginAccess: () => ({ preferences: () => ({}) }) };
    const projects = new Projects(store, settings as never, folder, forwarder);
    const asking: ProjectStanding[] = [
      {
        projectId: "asks",
        title: "Shop",
        state: "question",
        text: "Which colour?",
        // What a place needs to take the answer by itself, read back from the log as well.
        choice: {
          questionId: expect.any(String) as string,
          promptId: "colour",
          options: [{ label: "Red", description: "Warm" }],
        },
      },
    ];
    try {
      expect(projects.standings.of(tenantId)).toEqual([]);
      await Bun.sleep(300);
      expect(projects.standings.of(tenantId)).toEqual(asking);

      // Opening it puts the session in its place.
      const opened = await openTestSession({
        ...options,
        projectId: "asks",
        core: projects.core(),
      });
      const [first] = store.state.projects;
      if (!first) throw new Error("no record");
      projects.standings.opened(first, opened.session);
      await Bun.sleep(200);
      expect(projects.standings.of(tenantId)).toEqual(asking);
      await opened.session.close();
    } finally {
      await projects.stop();
    }
  } finally {
    await rm(folder, { recursive: true, force: true });
  }
});
