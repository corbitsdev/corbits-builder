import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { SpawnRequest } from "@corbits-builder/agent-runtime";
import {
  StartRefusal,
  type Concept,
  type Filed,
  type StarterProject,
} from "@corbits-builder/plugin";
import {
  manageRuns,
  type Project,
} from "@corbits-builder/plugin-host/coordinator";
import type { Database } from "../db/index.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { createDelegation } from "./delegation.ts";
import { projectSession, type ProjectPort } from "./project-session.ts";
import {
  memoryRunControl,
  runAccess,
  seedProject,
  testDatabase,
} from "./projects.testing.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

const unused = () => {
  throw new Error("not read by this call");
};

const nothingFiled: Filed = {
  versions: new Map(),
  approved: () => undefined,
  document: unused,
  design: unused,
  startHere: () => undefined,
};

const port: ProjectPort = {
  state: unused,
  values: async () => ({}),
  check: unused,
  following: unused,
  setFollowing: unused,
  plan: unused,
  savePlan: unused,
  hasCredential: unused,
  workStanding: unused,
  assignmentContext: async () => ({ filed: nothingFiled, preferences: {} }),
};

// The installed agent that plays the designer role, which concepts start.
const designer = [...CATALOG.agents].find(
  ([, agent]) => agent.role.name === "designer",
)?.[0];

// A workflow action whose start asks for these concepts, as the designer's starter does.
const conceptAction = (concepts: readonly Concept[]) =>
  ({
    plugin: "designer",
    action: "mockup",
    packs: [],
    builder: { start: {} },
    starter: {
      run: async (
        _start: unknown,
        _input: unknown,
        project: StarterProject,
      ) => {
        const outcomes = await project.startConcepts({
          agent: designer!,
          concepts,
          assignment: (_filed, concept) => `Design ${concept.label}`,
          busy: (label) => new StartRefusal(`${label} is busy`),
        });
        return { runs: outcomes, notStarted: [] };
      },
    },
  }) as unknown as Parameters<Project<SpawnRequest>["start"]>[0];

describe.skipIf(PG_TEST_URL === undefined)("the coordinator's session", () => {
  let database: Database;
  let drop: () => Promise<void>;
  let dataDir: string;

  beforeAll(async () => {
    ({ database, drop } = await testDatabase(PG_TEST_URL!, "session"));
    dataDir = await mkdtemp(join(tmpdir(), "project-session-"));
  });
  afterAll(async () => {
    await drop?.();
    await rm(dataDir, { recursive: true, force: true });
  });

  async function setup() {
    const { projectId } = await seedProject(database);
    const core = memoryRunControl();
    const delegation = createDelegation({
      db: database,
      runs: core.control,
      access: runAccess,
      resumeHistory: (entries) => entries.map((entry) => ({ carried: entry })),
      specialistRef: (plugin, agent) => `specialist/${plugin}/${agent}`,
    });
    const parentRunId = `c-${projectId}`;
    const actor = { principal: "host", scope: { project: projectId } };
    let calls = 0;
    // Each tool call of the coordinator acts through a session of its own.
    const session = () =>
      projectSession(
        { delegation, catalog: CATALOG, dataDir },
        { projectId, parentRunId, callId: `call-${++calls}`, actor },
        port,
      );
    // The worker starts each admitted spawn as the coordinator's child.
    const spawn = (spawns: readonly SpawnRequest[]) => {
      for (const { childRunId } of spawns)
        core.put({
          runId: childRunId,
          parentRunId,
          labels: { project: projectId },
        });
    };
    const concepts = (...labels: string[]) =>
      session().start(
        conceptAction(
          labels.map((label) => ({ label, direction: `${label} direction` })),
        ),
        {},
        "",
        undefined,
      );
    return { core, session, spawn, concepts };
  }

  test("five design concepts may be at work at once, and a sixth is refused with too_many_concepts", async () => {
    const { session, spawn, concepts } = await setup();
    const first = await concepts("Calm", "Bold", "Warm", "Stark");
    spawn(first.spawns);
    const fifth = await concepts("Playful");
    expect(fifth.runs).toEqual([
      expect.objectContaining({ concept: "Playful", status: "pending" }),
    ]);
    spawn(fifth.spawns);
    expect((await session().working()).length).toBe(5);

    const sixth = await concepts("Retro").catch((error: unknown) => error);
    expect(sixth).toBeInstanceOf(StartRefusal);
    expect((sixth as StartRefusal).message).toStartWith("too_many_concepts");
    // A refused start admits nothing.
    expect((await session().working()).length).toBe(5);
  });

  test("the coordinator's runs stop ends a live run as stopped_by_coordinator and leaves an ended one", async () => {
    const { core, session, spawn, concepts } = await setup();
    const started = await concepts("Calm", "Bold");
    spawn(started.spawns);
    const [live, ended] = started.spawns.map((each) => each.childRunId);
    core.runs.get(ended!)!.status = "completed";

    const outcome = await manageRuns(session(), {
      operation: "stop",
      runIds: [live, ended],
    });
    expect(JSON.parse(outcome.content)).toEqual({
      stopped: [live],
      alreadyEnded: [{ runId: ended, status: "completed" }],
    });
    expect(core.cancelled).toEqual([
      { runId: live!, reason: "stopped_by_coordinator" },
    ]);
  });
});
