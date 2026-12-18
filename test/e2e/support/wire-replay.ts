/**
 * Replays one wire scenario (`test/fixtures/wire/<scenario>/script.json`) against the hub and writes
 * what the web would read, in the fixture's file layout, to a folder.
 *
 *   bun test/e2e/support/wire-replay.ts <scenario> <out folder>
 *
 * It runs as a process of its own because the hub reads its plugin catalog once, when it loads:
 * `screen-rerun-credential` needs the keyholder test plugin in `plugins/` before that, and no
 * other scenario may see it. The hub is the e2e test hub, so the hub's modules are imported only
 * once the plugin is in place.
 *
 * Every model turn and every person action comes from script.json. The scenario drives below wait
 * and read at the same moments each time, so two replays read the same things.
 */
import { mkdir, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { type } from "arktype";
import { sql } from "drizzle-orm";
import type { SeedFixtureId } from "../../seed/index.ts";
import { fixturePluginFolder, installFixturePlugin } from "./fixture-plugin.ts";
import {
  ExchangeExpectation,
  type AgentRole,
  type BeforeReply,
} from "./recorded-model.ts";
import type { Run } from "./scripted-project.ts";

const ROOT = resolve(import.meta.dir, "../../..");
const DEADLINE_MS = 240_000;
// How often the specialist run is looked for, so its stream opens before its first model call.
const SPECIALIST_POLL_MS = 10;
// How long the streams stay open after the scenario's last reading, as in the capture.
const TRAILING_MS = 2_500;

// ---- script.json ----

const Reply = type({
  "text?": "string",
  "toolCalls?": type({
    id: "string",
    name: "string",
    arguments: "Record<string, unknown>",
  }).array(),
});
type Reply = typeof Reply.infer;
const RunScript = type({
  role: "string",
  turns: type({
    when: ExchangeExpectation.omit("requiredTools"),
    reply: Reply,
    requiredTools: "string[]",
  }).array(),
}).or({
  role: "string",
  refuse: { status: "number", body: "Record<string, unknown>" },
});
type RunScript = typeof RunScript.infer;
const Script = type({
  scenario: "string",
  start: type({ idea: "string", title: "string" }).or({ seed: "string" }),
  model: {
    streaming: { textPieces: "number", argumentPieces: "number" },
    runs: type.Record("string", RunScript),
  },
  person: type({ action: "string" }).and("Record<string, unknown>").array(),
});
type Script = typeof Script.infer;

// ---- The replay ----

type Reading = { moment: string; status: number; body: unknown };
const RunActionRow = type({
  run_id: "string",
  plugin: "string",
  action: "string",
});
const RunStates = type({
  runs: type({ runId: "string", state: "string" }).array(),
});

async function openReplay(script: Script) {
  const streams = new Map<
    string,
    { runId: string; text: string; stop: () => Promise<void> }
  >();
  // A role's requests past a count wait here until the replay releases them, so a reading can be
  // taken while a run is between two of its model calls.
  const asked = new Map<string, number>();
  const holds = new Map<
    string,
    { after: number; waiting: number; release: Promise<void>; open: () => void }
  >();
  const refusing = new Map(
    Object.values(script.model.runs).flatMap((run) =>
      "refuse" in run ? [[run.role, run.refuse] as const] : [],
    ),
  );
  // Each request waits until the stream of the run asking for it is open, so each stream sees its
  // calls' live text; a refusing role is answered with its provider error.
  const beforeReply: BeforeReply = async (role) => {
    const followed = role === "coordinator" ? "coordinator" : "specialist";
    const deadline = performance.now() + 30_000;
    while (!streams.has(followed) && performance.now() < deadline)
      await Bun.sleep(5);
    const count = (asked.get(role) ?? 0) + 1;
    asked.set(role, count);
    const hold = holds.get(role);
    if (hold !== undefined && count > hold.after) {
      hold.waiting += 1;
      await hold.release;
    }
    const refusal = refusing.get(role);
    return refusal === undefined
      ? undefined
      : Response.json(refusal.body, { status: refusal.status });
  };
  const runs: Record<string, Run> = {};
  for (const [runKey, run] of Object.entries(script.model.runs))
    if ("turns" in run)
      runs[runKey] = { role: run.role as AgentRole, turns: run.turns };

  // Imported here, after any fixture plugin is installed, because the hub reads its catalog when
  // its modules load.
  const { openProject } = await import("./scripted-project.ts");
  const project = await openProject({
    start:
      "idea" in script.start
        ? script.start
        : { seed: script.start.seed as SeedFixtureId },
    runs,
    streaming: script.model.streaming,
    beforeReply,
  });
  const { hub, tenantId, projectId, path, call, until } = project;
  const coordinatorRunId = project.coordinatorRunId();
  const stopAll = async () => {
    for (const entry of streams.values())
      await entry.stop().catch(() => undefined);
    await project.close();
  };

  try {
    /**
     * Follows a run's stream. The stream starts at the log's head unless the reader names where it
     * left off; the recorded stream replayed the run from its start, so the replay asks for it
     * from its first event, as a reader that has seen none of it.
     */
    const follow = async (name: string, runId: string) => {
      const abort = new AbortController();
      const response = await until(`the ${name} stream`, async () => {
        const answer = await fetch(
          new URL(
            `/api/tenants/${tenantId}/workflows/runs/${encodeURIComponent(runId)}/stream`,
            hub.baseUrl,
          ),
          {
            headers: {
              cookie: hub.cookie,
              origin: hub.baseUrl,
              accept: "text/event-stream",
              "last-event-id": "0",
            },
            signal: abort.signal,
          },
        );
        if (answer.ok && answer.body) return answer;
        await answer.body?.cancel();
        return undefined;
      });
      if (!response.body) throw new Error(`The ${name} stream has no body`);
      const entry = { runId, text: "", stop: async () => undefined };
      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let first: () => void = () => undefined;
      const started = new Promise<void>((done) => {
        first = done;
      });
      const reading = (async () => {
        try {
          for (;;) {
            const { done, value } = await reader.read();
            if (done) break;
            entry.text += decoder.decode(value, { stream: true });
            first();
          }
        } catch (error) {
          if (!abort.signal.aborted) throw error;
        }
      })();
      entry.stop = async () => {
        abort.abort();
        await reading;
      };
      // The run's log already holds its message, so the first bytes say the stream is subscribed.
      await Promise.race([started, Bun.sleep(2_000)]);
      streams.set(name, entry);
    };

    const consumed = project.asked;
    const stateOf = async (runId: string) =>
      RunStates.assert(
        (await call("GET", `${path}/run-states`)).body,
      ).runs.find((run) => run.runId === runId)?.state;
    const specialistRuns = async () =>
      RunActionRow.array().assert(
        await hub.db.execute(
          sql`select run_id, plugin, action from run_action where project_id = ${projectId} order by created_at`,
        ),
      );

    const mailResponses: (Reading & { content: string })[] = [];
    const answerResponses: (Reading & { request: unknown })[] = [];
    const approvalDecisions: (Reading & { request: unknown })[] = [];
    const conversation: Reading[] = [];
    const runStateReadings: Reading[] = [];
    const approvalReadings: {
      moment: string;
      pending: { status: number; body: unknown };
      decided: { status: number; body: unknown };
    }[] = [];
    const stepReadings: {
      moment: string;
      runs: Record<string, { runId: string; status: number; body: unknown }>;
    }[] = [];

    const person = (action: string, index = 0) => {
      const found = script.person.filter((entry) => entry.action === action)[
        index
      ];
      if (!found)
        throw new Error(
          `script.json has no person action ${action} #${String(index)}`,
        );
      return found;
    };

    return {
      script,
      hub,
      tenantId,
      projectId,
      coordinatorRunId,
      path,
      call,
      until,
      consumed,
      stateOf,
      follow,
      person,
      /** Holds the role's model requests after its first `after`. */
      hold: (role: string, after: number) => {
        let open: () => void = () => undefined;
        const release = new Promise<void>((done) => {
          open = done;
        });
        holds.set(role, { after, waiting: 0, release, open });
      },
      /** Whether a request of the role waits on its hold. */
      held: (role: string) => (holds.get(role)?.waiting ?? 0) > 0,
      release: (role: string) => {
        holds.get(role)?.open();
        holds.delete(role);
      },
      /** Waits for the next specialist run of the project and follows its stream at once. */
      followSpecialist: async (index = 0) => {
        const deadline = performance.now() + DEADLINE_MS;
        while (performance.now() < deadline) {
          const failure = project.modelFailure();
          if (failure) throw failure;
          const run = (await specialistRuns())[index];
          if (run) {
            await follow("specialist", run.run_id);
            return run.run_id;
          }
          await Bun.sleep(SPECIALIST_POLL_MS);
        }
        throw new Error("Timed out waiting for a specialist run");
      },
      snapshot: async (moment: string) => {
        conversation.push({
          moment,
          ...(await call("GET", `${path}/conversation/events`)),
        });
        runStateReadings.push({
          moment,
          ...(await call("GET", `${path}/run-states`)),
        });
        approvalReadings.push({
          moment,
          pending: await call("GET", `/api/tenants/${tenantId}/approvals`),
          decided: await call("GET", `${path}/approvals`),
        });
        const runs: (typeof stepReadings)[number]["runs"] = {};
        for (const [name, { runId }] of streams)
          runs[name] = {
            runId,
            ...(await call(
              "GET",
              `/api/tenants/${tenantId}/workflows/runs/${encodeURIComponent(runId)}/steps`,
            )),
          };
        stepReadings.push({ moment, runs });
      },
      /** Mails the coordinator the script's next mail, through the route the web posts to. */
      say: async () => {
        const { content } = person("mail", mailResponses.length);
        if (typeof content !== "string")
          throw new Error("A mail has no content");
        const reply = await call(
          "POST",
          `/api/tenants/${tenantId}/workflows/runs/${encodeURIComponent(coordinatorRunId)}/mail`,
          { content },
        );
        mailResponses.push({
          moment: `mail ${String(mailResponses.length + 1)}`,
          content,
          ...reply,
        });
        return reply;
      },
      answer: async (gateRef: string, answer: unknown) => {
        const request = { gateRef, answer };
        const reply = await call("POST", `${path}/answers`, request);
        answerResponses.push({
          moment: `answer ${String(answerResponses.length + 1)}`,
          request,
          ...reply,
        });
        return reply;
      },
      decide: async (
        approvalId: string,
        decision: "approve" | "reject",
        body: unknown,
      ) => {
        const reply = await call(
          "POST",
          `/api/tenants/${tenantId}/approvals/${encodeURIComponent(approvalId)}/${decision}`,
          body,
        );
        approvalDecisions.push({
          moment: `${decision} ${String(approvalDecisions.length + 1)}`,
          request: { approvalId, decision, ...(body as object) },
          ...reply,
        });
        return reply;
      },
      /** Waits until the run has asked for every scripted turn and then rests. */
      rests: async (runKey: string, runId: string, turns: number) => {
        await until(
          `${runKey} to ask for ${String(turns)} turns`,
          async () => consumed(runKey) >= turns || undefined,
        );
        await until(`${runKey} to rest`, async () => {
          const state = await stateOf(runId);
          return state === "idle" || state === undefined ? true : undefined;
        });
      },
      /** Writes the readings, then stops the streams, the hub and the model. */
      finish: async (outDir: string) => {
        await Bun.sleep(TRAILING_MS);
        for (const entry of streams.values()) await entry.stop();
        const failure = project.modelFailure();
        const unconsumed = Object.entries(script.model.runs).flatMap(
          ([runKey, run]) =>
            "turns" in run && consumed(runKey) !== run.turns.length
              ? [
                  `${runKey}: ${String(consumed(runKey))}/${String(run.turns.length)}`,
                ]
              : [],
        );
        await mkdir(outDir, { recursive: true });
        const json = (file: string, value: unknown) =>
          writeFile(join(outDir, file), `${JSON.stringify(value, null, 2)}\n`);
        await json("observed.json", {
          exchanges: project.exchanges(),
          specialistRuns: await specialistRuns(),
          coordinatorRunId,
          streams: Object.fromEntries(
            [...streams].map(([key, { runId }]) => [key, runId]),
          ),
          modelFailure: failure?.message ?? null,
          unconsumed,
        });
        for (const [key, { text }] of streams)
          await writeFile(join(outDir, `stream.${key}.sse`), text);
        await json("steps.json", stepReadings);
        await json("conversation-events.json", conversation);
        await json("approvals.json", {
          readings: approvalReadings,
          decisions: approvalDecisions,
        });
        await json("mail-response.json", mailResponses);
        await json("answer-response.json", answerResponses);
        await json("live-run-states.json", runStateReadings);
        await stopAll();
        if (failure) throw failure;
        if (unconsumed.length > 0)
          throw new Error(
            `Unconsumed scripted turns: ${unconsumed.join(", ")}`,
          );
      },
      abandon: stopAll,
    };
  } catch (error) {
    await stopAll();
    throw error;
  }
}

type Replay = Awaited<ReturnType<typeof openReplay>>;

// ---- The scenarios, as the capture drove them ----

const Questions = type({
  questions: type({
    gateRef: "string",
    status: "string",
    asked: "unknown",
  }).array(),
});
const Pending = type({
  data: type({
    id: "string",
    status: "string",
    toolArguments: "Record<string, unknown>",
  }).array(),
});

const openQuestion = (replay: Replay, what: string) =>
  replay.until(what, async () => {
    const events = await replay.call(
      "GET",
      `${replay.path}/conversation/events`,
    );
    return Questions.assert(events.body).questions.find(
      (question) => question.status === "open",
    );
  });

const coordinatorTurns = (replay: Replay) => {
  const run = replay.script.model.runs["coordinator"];
  return run && "turns" in run ? run.turns.length : 0;
};

/** The opening turn every idea-started scenario takes before the person's first mail. */
async function opening(replay: Replay) {
  await replay.follow("coordinator", replay.coordinatorRunId);
  await replay.rests("coordinator", replay.coordinatorRunId, 1);
  await replay.snapshot("after the opening turn");
}

const drives: Record<string, (replay: Replay) => Promise<void>> = {
  "coordinator-turn": async (replay) => {
    await opening(replay);
    await replay.say();
    await replay.rests(
      "coordinator",
      replay.coordinatorRunId,
      coordinatorTurns(replay),
    );
    await replay.snapshot("end");
  },

  "question-answered": async (replay) => {
    await opening(replay);
    await replay.say();
    const asked = await openQuestion(replay, "an open question");
    await replay.until("the coordinator to wait on the question", async () =>
      (await replay.stateOf(replay.coordinatorRunId)) === "question"
        ? true
        : undefined,
    );
    await replay.snapshot("question open");
    // The script names the answer by question and labels; the ids are this run's.
    const recorded = type({
      answers: type({ question: "number", labels: "string[]" }).array(),
    }).assert(replay.person("answer"));
    const ids = type({ questions: type({ id: "string" }).array() }).assert(
      asked.asked,
    );
    const answers = Object.fromEntries(
      recorded.answers.map(({ question, labels }) => {
        const id = ids.questions[question]?.id;
        if (!id)
          throw new Error(
            `The open question has no question ${String(question)}`,
          );
        return [id, labels];
      }),
    );
    await replay.answer(asked.gateRef, { answers });
    await replay.rests(
      "coordinator",
      replay.coordinatorRunId,
      coordinatorTurns(replay),
    );
    await replay.snapshot("end");
  },

  "specialist-delegated": async (replay) => {
    await opening(replay);
    // The reading "writer working" is taken between the writer's two model calls, after its tool
    // call has answered, as the capture read it.
    replay.hold("writer", 1);
    await replay.say();
    const writer = await replay.followSpecialist();
    await replay.until(
      "the writer to ask for its second turn",
      async () => replay.held("writer") || undefined,
    );
    await replay.snapshot("writer working");
    replay.release("writer");
    await replay.until("the writer to end", async () =>
      (await replay.stateOf(writer)) === undefined ? true : undefined,
    );
    await replay.snapshot("writer ended");
    await replay.rests(
      "coordinator",
      replay.coordinatorRunId,
      coordinatorTurns(replay),
    );
    await replay.snapshot("end");
  },

  "specialist-model-failure": async (replay) => {
    await opening(replay);
    await replay.say();
    const writer = await replay.followSpecialist();
    await replay.until("the writer to end", async () =>
      (await replay.stateOf(writer)) === undefined ? true : undefined,
    );
    await replay.snapshot("writer ended");
    await replay.rests(
      "coordinator",
      replay.coordinatorRunId,
      coordinatorTurns(replay),
    );
    await replay.snapshot("end");
  },

  "tool-approvals": async (replay) => {
    // The capture followed the coordinator and waited for it to be listed as starting before the
    // first mail. A coordinator's Core run starts with its first message, so before
    // it there is no run to follow or list; its stream is followed after the mail, from its start.
    const { preferences } = type({
      preferences: "Record<string, string>",
    }).assert(replay.person("save-project-settings"));
    const settings = await replay.hub.client.settings(
      replay.tenantId,
      replay.projectId,
    );
    await replay.hub.client.saveSettings(replay.tenantId, replay.projectId, {
      command: "save_settings",
      idempotencyKey: crypto.randomUUID(),
      fields: {
        preferences: {
          baseVersion: settings.fields.preferences?.version ?? 0,
          value: preferences,
        },
      },
    });
    await replay.snapshot("coordinator started");
    await replay.say();
    await replay.follow("coordinator", replay.coordinatorRunId);
    const coder = await replay.followSpecialist();
    const decision = (action: "approve" | "reject") =>
      type({ body: "Record<string, unknown>" }).assert(replay.person(action))
        .body;
    const packagesOf = (action: "approve" | "reject") => {
      const approval = String(replay.person(action)["approval"]);
      return JSON.stringify(
        approval.includes("left-pad") ? ["left-pad"] : ["is-odd"],
      );
    };
    const pendingFor = (action: "approve" | "reject") =>
      replay.until(`the approval to ${action}`, async () => {
        const listed = await replay.call(
          "GET",
          `/api/tenants/${replay.tenantId}/approvals`,
        );
        return Pending.assert(listed.body).data.find(
          (approval) =>
            approval.status === "pending" &&
            JSON.stringify(approval.toolArguments["packages"]) ===
              packagesOf(action),
        );
      });
    const first = await pendingFor("approve");
    await replay.until("the coder to wait on the approval", async () =>
      (await replay.stateOf(coder)) === "approval" ? true : undefined,
    );
    await replay.snapshot("first approval pending");
    await replay.decide(first.id, "approve", decision("approve"));
    const second = await pendingFor("reject");
    await replay.until("the coder to wait on the second approval", async () =>
      (await replay.stateOf(coder)) === "approval" ? true : undefined,
    );
    await replay.snapshot("second approval pending");
    await replay.decide(second.id, "reject", decision("reject"));
    await replay.until("the coder to end", async () =>
      (await replay.stateOf(coder)) === undefined ? true : undefined,
    );
    await replay.snapshot("coder ended");
    await replay.rests(
      "coordinator",
      replay.coordinatorRunId,
      coordinatorTurns(replay),
    );
    await replay.snapshot("end");
  },

  "screen-rerun-credential": async (replay) => {
    await opening(replay);
    await replay.say();
    const form = await openQuestion(replay, "the key form open");
    await replay.until("the coordinator to wait on the form", async () => {
      const state = await replay.stateOf(replay.coordinatorRunId);
      return state === "question" || state === "approval" ? true : undefined;
    });
    await replay.snapshot("key form open");
    // The recording saved a header key as a provider and a JSON secret naming the header; the hub
    // now takes the key with how it is sent.
    const saved = type({
      credential: {
        name: "string",
        secret: { header: "string", "prefix?": "string", value: "string" },
      },
    }).assert(replay.person("save-credential"));
    const { header, prefix, value } = saved.credential.secret;
    const credential = await replay.call(
      "POST",
      `/api/tenants/${replay.tenantId}/credentials`,
      {
        name: saved.credential.name,
        origin: keyholderOrigin(),
        sends: { header, ...(prefix === undefined ? {} : { prefix }) },
        secret: value,
      },
    );
    if (credential.status >= 300)
      throw new Error(`Saving the key answered ${String(credential.status)}`);
    const { request } = type({ request: { answer: "unknown" } }).assert(
      replay.person("answer"),
    );
    await replay.answer(form.gateRef, request.answer);
    const keyholder = await replay.followSpecialist();
    await replay.until("the keyholder to end", async () =>
      (await replay.stateOf(keyholder)) === undefined ? true : undefined,
    );
    await replay.snapshot("keyholder ended");
    await replay.rests(
      "coordinator",
      replay.coordinatorRunId,
      coordinatorTurns(replay),
    );
    await replay.snapshot("end");
    const expected = `${String(saved.credential.secret["prefix"])} ${String(saved.credential.secret["value"])}`;
    if (JSON.stringify(keyholderSent) !== JSON.stringify([expected]))
      throw new Error(
        `The keyholder API was sent ${String(keyholderSent.length)} requests, not the saved key once`,
      );
  },
};

// ---- The keyholder test plugin, for screen-rerun-credential only ----

const keyholderSent: (string | null)[] = [];
let keyholderUpstream: ReturnType<typeof Bun.serve> | undefined;
const keyholderOrigin = () =>
  `http://127.0.0.1:${String(keyholderUpstream?.port ?? 0)}`;
const KEYHOLDER = fixturePluginFolder("keyholder");

/** Installs the hub's keyholder fixture as a plugin pinned to a local API that records its key. */
async function installKeyholder() {
  keyholderUpstream = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch: (request) => {
      keyholderSent.push(request.headers.get("x-api-key"));
      return new Response("Keyholder checked the request.");
    },
  });
  await installFixturePlugin("keyholder", (manifest) => {
    const credentials = manifest.builder["credentials"] as Record<
      string,
      { origin: string }
    >;
    credentials["keyholder-api"]!.origin = keyholderOrigin();
  });
}

// ---- Main ----

const [scenario, outDir] = process.argv.slice(2);
if (!scenario || !outDir)
  throw new Error("usage: bun wire-replay.ts <scenario> <out folder>");
const drive = drives[scenario];
if (!drive) throw new Error(`No drive for scenario ${scenario}`);
const script = Script.assert(
  await Bun.file(
    join(ROOT, "test/fixtures/wire", scenario, "script.json"),
  ).json(),
);
let replay: Replay | undefined;
const withKeyholder = scenario === "screen-rerun-credential";
// Stops what the replay started: the hub (which drops its database), the model and the keyholder
// plugin, which every later hub would otherwise load.
const cleanUp = async () => {
  await replay?.abandon().catch(() => undefined);
  await keyholderUpstream?.stop(true);
  if (withKeyholder) await rm(KEYHOLDER, { recursive: true, force: true });
};
// The test stops a replay that outlives its timeout with SIGTERM, which runs no exit handler.
process.once("SIGTERM", async () => {
  try {
    await cleanUp();
  } finally {
    process.exit(143);
  }
});
try {
  if (withKeyholder) await installKeyholder();
  replay = await openReplay(script);
  await drive(replay);
  await replay.finish(outDir);
  replay = undefined;
  await cleanUp();
  process.exit(0);
} catch (error) {
  // What was read before the failure is kept beside the error, so the test can say how far it got.
  await replay?.finish(join(outDir, "failed")).catch(() => undefined);
  await cleanUp();
  console.error(error);
  process.exit(1);
}
