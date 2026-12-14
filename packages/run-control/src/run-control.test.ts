// RunControl and the node on a real Postgres. Runs are driven by Core's
// reference executor over the node's own binding, with a director written
// here, so each test decides exactly what the run's log holds.

import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { createHash, randomUUID } from "node:crypto";
import { createExecutor } from "@corbits-experimental/core-executor";
import {
  createRemotePorts,
  textRef,
  type Command,
  type ContentBlock,
  type Director,
  type Executor,
  type RemotePorts,
} from "@corbits-experimental/core-protocol";
import postgres from "postgres";
import {
  createNode,
  GateClosed,
  RunNotFound,
  type Actor,
  type Node,
  type RunEvent,
} from "./index.ts";
import { CORE_RELATIONS } from "./stores.ts";

const PG_TEST_URL = process.env["PG_TEST_URL"];

const WORKSPACE = { workspace: "w-1" };
const pat: Actor = { principal: "pat", scope: WORKSPACE };
const eraser: Actor = { principal: "pat", scope: WORKSPACE, erase: true };
const stranger: Actor = { principal: "sam", scope: { workspace: "w-2" } };
const WORKER = { id: "remote-1", token: "remote-worker-token" };
const sha256Hex = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

const now = (): string => new Date().toISOString();
const say = (role: "user" | "assistant", text: string): Command => ({
  type: "append",
  event: {
    kind: "turn.appended",
    data: { turn: { role, content: [{ type: "text", text }], at: now() } },
  },
});

// What the run does with a person's words: open two gates on "ask", call a
// tool on "lookup", end on "finish", and otherwise reply and rest.
function reaction(content: string): Command[] {
  switch (content) {
    case "ask":
      return [
        {
          type: "append",
          event: {
            kind: "gate.opened",
            data: {
              gateId: "question-1",
              type: "answer",
              call: { id: "call-q", name: "question", arguments: {} },
              request: { kind: "question", text: "Which colour?" },
            },
          },
        },
        {
          type: "append",
          event: {
            kind: "gate.opened",
            data: {
              gateId: "approval-1",
              type: "approval",
              call: { id: "call-a", name: "deploy", arguments: {} },
            },
          },
        },
      ];
    case "lookup": {
      const call = { id: "call-l", name: "lookup", arguments: { q: "x" } };
      return [
        {
          type: "append",
          event: {
            kind: "turn.appended",
            data: {
              turn: {
                role: "assistant",
                content: [{ type: "tool_call", ...call }],
                at: now(),
              },
            },
          },
        },
        {
          type: "issue",
          port: "tools",
          op: "run",
          input: { call, grants: [] },
        },
      ];
    }
    case "finish":
      return [
        say("assistant", "Bye."),
        { type: "complete", output: textRef("Bye.") },
      ];
    default:
      return [say("assistant", `Echo: ${content}`)];
  }
}

const director: Director = {
  ref: "tester",
  hash: "tester-1",
  decide: (state, cause) => {
    if (cause.type === "started") {
      const payload = state.status.trigger?.payload as
        | { content: string | ContentBlock[] }
        | undefined;
      const content = payload?.content ?? "";
      if (typeof content !== "string") {
        return [
          {
            type: "append",
            event: {
              kind: "turn.appended",
              data: { turn: { role: "user", content, at: now() } },
            },
          },
        ];
      }
      return [say("user", content), ...reaction(content)];
    }
    if (cause.type === "input" && cause.event.kind === "input.message") {
      const { content = "", attachments = [] } = cause.event.data.message;
      const documents = attachments.map((attachment) => ({
        type: "document" as const,
        title: attachment.name,
        source: {
          kind: "blob" as const,
          blob: attachment.blob,
          mediaType: attachment.mediaType,
          size: attachment.size,
        },
      }));
      return [
        {
          type: "append",
          event: {
            kind: "turn.appended",
            data: {
              turn: {
                role: "user",
                content: [{ type: "text", text: content }, ...documents],
                at: now(),
              },
            },
          },
        },
        ...reaction(content),
      ];
    }
    if (cause.type === "input" && cause.event.kind === "input.answer") {
      return [
        {
          type: "append",
          event: {
            kind: "gate.cleared",
            data: { gateId: cause.event.data.gateId },
          },
        },
      ];
    }
    if (cause.type === "outcome" && cause.intent.kind === "intent.tools.run") {
      return [say("assistant", "Found it.")];
    }
    return [];
  },
};

describe.skipIf(PG_TEST_URL === undefined)("run-control on Postgres", () => {
  const database = `builder_core_test_rc_${randomUUID().replaceAll("-", "").slice(0, 12)}`;
  let admin: postgres.Sql;
  let url: string;
  let node: Node;
  let ports: RemotePorts;
  let executor: Executor;
  let executorId: string;

  const drive = async (runId: string): Promise<void> => {
    await executor.run(runId);
  };

  const start = async (content: string, project = "p-1"): Promise<string> => {
    const runId = await node.control.start(pat, {
      ref: director.ref,
      labels: { ...WORKSPACE, project },
      content,
    });
    await drive(runId);
    return runId;
  };

  const kinds = (events: readonly RunEvent[]): string[] =>
    events.map((event) => event.kind);

  beforeAll(async () => {
    admin = postgres(PG_TEST_URL ?? "", { max: 1, onnotice: () => {} });
    await admin.unsafe(`CREATE DATABASE ${database}`);
    const at = new URL(PG_TEST_URL ?? "");
    at.pathname = `/${database}`;
    url = at.href;
    node = await createNode({
      databaseUrl: url,
      schema: "core",
      workerTokens: [{ id: WORKER.id, sha256: sha256Hex(WORKER.token) }],
      onError: () => {},
    });
    ports = createRemotePorts(node.connect());
    ({ executorId } = await ports.work.identity());
    executor = createExecutor({
      executorId,
      ports: {
        logStore: ports.logStore,
        lease: ports.lease,
        inbox: ports.inbox,
        blobs: ports.blobs,
        tools: {
          run: async ({ call }) => ({
            ok: true,
            output: {
              result: {
                callId: call.id,
                content: "found",
                detail: { hits: 1 },
              },
            },
          }),
          list: async () => ({ ok: true, output: { tools: [] } }),
        },
      },
      directors: async (ref) => (ref === director.ref ? director : undefined),
    });
  });

  afterAll(async () => {
    await executor?.stop();
    await ports?.[Symbol.asyncDispose]();
    await node?.[Symbol.asyncDispose]();
    await admin?.unsafe(`DROP DATABASE IF EXISTS ${database} WITH (FORCE)`);
    await admin?.end();
  });

  test("Core's ten relations are in core and none is in public", async () => {
    const sql = postgres(url, { max: 1, onnotice: () => {} });
    const rows = await sql<{ schema: string; name: string }[]>`
      SELECT table_schema AS schema, table_name AS name
      FROM information_schema.tables
      WHERE table_schema IN ('core', 'public')`;
    await sql.end();
    const of = (schema: string) =>
      rows
        .filter((row) => row.schema === schema)
        .map((row) => row.name)
        .toSorted();
    expect(of("core")).toEqual(CORE_RELATIONS.toSorted());
    expect(of("public")).toEqual([]);
  });

  test("a started run is deployed until an executor takes it, then rests on its reply", async () => {
    const runId = await node.control.start(pat, {
      ref: director.ref,
      labels: { ...WORKSPACE, project: "p-start" },
      content: "hello",
    });
    expect(await node.control.status(pat, runId)).toMatchObject({
      runId,
      rootRunId: runId,
      directorRef: "tester",
      status: "pending",
      waiting: "starting",
      labels: { ...WORKSPACE, project: "p-start" },
      principal: "pat",
    });

    await drive(runId);

    expect(await node.control.status(pat, runId)).toMatchObject({
      status: "running",
      waiting: "idle",
    });
    const events = (await node.control.events(pat, runId)).events;
    expect(kinds(events)).toEqual(["started", "turn", "turn", "rested"]);
    const page = await node.control.list(pat, {
      labels: { project: "p-start" },
    });
    expect(page.runs.map((run) => run.runId)).toEqual([runId]);
  });

  test("a named start is idempotent", async () => {
    const runId = `r-${randomUUID()}`;
    const run = {
      ref: director.ref,
      labels: { ...WORKSPACE, project: "p-named" },
      content: "hello",
      runId,
    };
    expect(await node.control.start(pat, run)).toBe(runId);
    expect(await node.control.start(pat, run)).toBe(runId);
  });

  test("a start with attachments opens on one turn that names them and holds an image as itself", async () => {
    const image = new Uint8Array([137, 80, 78, 71]);
    const runId = await node.control.start(pat, {
      ref: director.ref,
      labels: { ...WORKSPACE, project: "p-attached" },
      content: "hello",
      attachments: [
        { name: "shot.png", mediaType: "image/png", bytes: image },
        {
          name: "notes.txt",
          mediaType: "text/plain",
          bytes: new TextEncoder().encode("notes"),
        },
      ],
    });
    await drive(runId);

    const [opening] = await node.control.conversation(pat, runId);
    expect(opening).toMatchObject({
      role: "user",
      principal: "pat",
      content: [
        {
          type: "text",
          text: "hello\n\nAttachments: shot.png (image/png), notes.txt (text/plain)",
        },
        { type: "image", mediaType: "image/png", size: image.length },
      ],
    });
    expect(opening?.content).toHaveLength(2);
  });

  test("a message with an attachment reaches the run, its sender recorded and its document kept", async () => {
    const runId = await start("hello");
    const bytes = new TextEncoder().encode("the brief");

    const { messageId } = await node.control.send(pat, runId, {
      content: "read this",
      attachments: [{ name: "brief.txt", mediaType: "text/plain", bytes }],
    });
    await drive(runId);

    const events = (await node.control.events(pat, runId)).events;
    expect(events.find((event) => event.kind === "message")).toMatchObject({
      inputId: messageId,
      principal: "pat",
    });
    const conversation = await node.control.conversation(pat, runId);
    const asked = conversation.find((entry) => entry.inputId === messageId);
    expect(asked).toMatchObject({ role: "user", principal: "pat" });
    const document = asked?.content.find((part) => part.type === "document");
    expect(document).toMatchObject({
      type: "document",
      name: "brief.txt",
      mediaType: "text/plain",
      size: bytes.length,
    });
    expect(conversation.at(-1)).toMatchObject({
      role: "assistant",
      content: [{ type: "text", text: "Echo: read this" }],
    });
  });

  test("a window that opens after a message still names its turn's sender, and pages on to the log's end", async () => {
    const runId = await start("hello");
    const { messageId } = await node.control.send(pat, runId, {
      content: "again",
    });
    await drive(runId);
    const whole = (await node.control.events(pat, runId)).events;
    const message = whole.find((event) => event.kind === "message");

    const from = (message?.seq ?? 0) + 1;
    const window = await node.control.events(pat, runId, { from, limit: 1 });
    expect(window.events).toMatchObject([
      { kind: "turn", entry: { inputId: messageId, principal: "pat" } },
    ]);
    expect(window.next).toBe(from + 1);
    const rest = await node.control.events(pat, runId, {
      from: window.next ?? from,
      limit: 1_000,
    });
    expect(rest.next).toBeUndefined();
    expect(rest.events.at(-1)?.kind).toBe("rested");
  });

  test("a send with an inputId is taken once", async () => {
    const runId = await start("hello");
    const message = { content: "once", inputId: `m-${randomUUID()}` };
    await node.control.send(pat, runId, message);
    await node.control.send(pat, runId, message);
    await drive(runId);

    const messages = (await node.control.events(pat, runId)).events.filter(
      (event) => event.kind === "message",
    );
    expect(messages).toHaveLength(1);
  });

  test("a tool call and its result are shown", async () => {
    const runId = await start("lookup");
    const events = (await node.control.events(pat, runId)).events;
    expect(events.find((event) => event.kind === "tool-issued")).toMatchObject({
      callId: "call-l",
      name: "lookup",
      arguments: { q: "x" },
    });
    expect(events.find((event) => event.kind === "tool-settled")).toMatchObject(
      {
        callId: "call-l",
        content: "found",
        detail: { hits: 1 },
      },
    );
    // The turn that called the tool is not a rest; the reply after it is.
    expect(kinds(events).filter((kind) => kind === "rested")).toHaveLength(1);
    expect(kinds(events).at(-1)).toBe("rested");
  });

  test("follow replays from a seq, then follows what comes", async () => {
    const runId = await start("hello");
    const whole = (await node.control.events(pat, runId)).events;
    const from = whole[1]?.seq ?? 1;
    const stop = new AbortController();
    const seen: RunEvent[] = [];
    const following = (async () => {
      for await (const event of node.control.follow(pat, runId, {
        from,
        signal: stop.signal,
      })) {
        seen.push(event);
        if (
          event.kind === "rested" &&
          seen.filter((e) => e.kind === "rested").length === 2
        )
          stop.abort();
      }
    })();

    await node.control.send(pat, runId, { content: "again" });
    await drive(runId);
    await following;

    expect(seen[0]?.seq).toBe(from);
    expect(kinds(seen)).toEqual([
      "turn",
      "turn",
      "rested",
      "message",
      "turn",
      "turn",
      "rested",
    ]);
  });

  test("follow ends with the run", async () => {
    const runId = await start("finish");
    const seen: RunEvent[] = [];
    for await (const event of node.control.follow(pat, runId, {
      signal: new AbortController().signal,
    })) {
      seen.push(event);
    }
    expect(seen.at(-1)).toMatchObject({
      kind: "ended",
      status: "completed",
      output: "Bye.",
    });
    expect(kinds(seen)).not.toContain("rested");
    expect(await node.control.status(pat, runId)).toMatchObject({
      status: "completed",
      waiting: "idle",
      output: "Bye.",
    });
  });

  test("gates are listed, answered by approval and by content, and refuse a second answer", async () => {
    const runId = await start("ask");

    expect(await node.control.status(pat, runId)).toMatchObject({
      waiting: "approval",
    });
    const gates = await node.control.gates(pat, { runId });
    expect(gates.map((gate) => [gate.gateId, gate.type]).toSorted()).toEqual([
      ["approval-1", "approval"],
      ["question-1", "answer"],
    ]);
    expect(gates.find((gate) => gate.type === "answer")).toMatchObject({
      runId,
      directorRef: "tester",
      call: { id: "call-q", name: "question" },
      request: { kind: "question", text: "Which colour?" },
    });
    const listed = await node.control.gates(pat, { labels: WORKSPACE });
    expect(listed.filter((gate) => gate.runId === runId)).toHaveLength(2);

    const approval = { runId, gateId: "approval-1" };
    await node.control.answer(pat, approval, { decision: "approved" });
    // Queued but not yet taken, the answer already closes the gate.
    await expect(
      node.control.answer(pat, approval, { decision: "denied", reason: "no" }),
    ).rejects.toBeInstanceOf(GateClosed);
    await drive(runId);
    expect(await node.control.status(pat, runId)).toMatchObject({
      waiting: "question",
    });

    const question = { runId, gateId: "question-1" };
    await node.control.answer(pat, question, { content: "Blue." });
    await drive(runId);
    await expect(
      node.control.answer(pat, question, { content: "Red." }),
    ).rejects.toBeInstanceOf(GateClosed);

    const events = (await node.control.events(pat, runId)).events;
    expect(events.filter((event) => event.kind === "gate-opened")).toHaveLength(
      2,
    );
    expect(
      events.filter((event) => event.kind === "gate-answered"),
    ).toMatchObject([
      { gateId: "approval-1", decision: "approved", principal: "pat" },
      { gateId: "question-1", content: "Blue.", principal: "pat" },
    ]);
    expect(await node.control.gates(pat, { runId })).toEqual([]);
  });

  test("cancel ends the run with its reason, and cancelling again is no error", async () => {
    const runId = await start("hello");

    await node.control.cancel(pat, runId, "stopped_by_person");
    await drive(runId);
    await node.control.cancel(pat, runId, "stopped_by_person");

    const record = await node.control.status(pat, runId);
    expect(record).toMatchObject({
      status: "cancelled",
      cancelReason: "stopped_by_person",
    });
    expect(record.endedAt).toBeDefined();
    const events = (await node.control.events(pat, runId)).events;
    expect(
      events.find((event) => event.kind === "cancel-requested"),
    ).toMatchObject({
      reason: "stopped_by_person",
      principal: "pat",
    });
    expect(events.at(-1)).toMatchObject({ kind: "ended", status: "cancelled" });
  });

  test("erase cancels and removes every run of the labels, and no other", async () => {
    const live = await start("hello", "p-erase");
    const ended = await start("finish", "p-erase");
    const kept = await start("hello", "p-kept");
    let erasing = true;
    // The executor takes the cancel that erasing asks of the live run.
    const pumping = (async () => {
      while (erasing) {
        await drive(live);
        await Bun.sleep(20);
      }
    })();

    const { erased } = await node.control.erase(eraser, { project: "p-erase" });
    erasing = false;
    await pumping;

    expect(erased.toSorted()).toEqual([live, ended].toSorted());
    await expect(node.control.status(pat, live)).rejects.toBeInstanceOf(
      RunNotFound,
    );
    await expect(node.control.events(pat, ended)).rejects.toBeInstanceOf(
      RunNotFound,
    );
    expect(
      (await node.control.list(pat, { labels: { project: "p-erase" } })).runs,
    ).toEqual([]);
    expect(await node.control.status(pat, kept)).toMatchObject({
      status: "running",
    });
  });

  test("a run outside the actor's scope is not found", async () => {
    const runId = await start("ask");

    await expect(node.control.status(stranger, runId)).rejects.toBeInstanceOf(
      RunNotFound,
    );
    await expect(node.control.events(stranger, runId)).rejects.toBeInstanceOf(
      RunNotFound,
    );
    await expect(
      node.control.send(stranger, runId, { content: "hi" }),
    ).rejects.toBeInstanceOf(RunNotFound);
    await expect(
      node.control.answer(
        stranger,
        { runId, gateId: "question-1" },
        { content: "x" },
      ),
    ).rejects.toBeInstanceOf(RunNotFound);
    await expect(
      node.control.cancel(stranger, runId, "no"),
    ).rejects.toBeInstanceOf(RunNotFound);
    expect((await node.control.list(stranger, { labels: {} })).runs).toEqual(
      [],
    );
    expect(await node.control.gates(stranger, {})).toEqual([]);
    await expect(
      node.control.start(stranger, {
        ref: director.ref,
        labels: { workspace: "w-1" },
        content: "hi",
      }),
    ).rejects.toThrow();
  });

  test("the binding serves only the executor's routes, and a worker token names its worker", async () => {
    const outside = await node.binding(
      new Request("http://hub/internal/core/runs"),
    );
    expect(outside.status).toBe(404);
    const identity = await node.binding(
      new Request("http://hub/internal/core/work/identity", {
        method: "POST",
        headers: { authorization: `Bearer ${node.connect().token}` },
      }),
    );
    expect(identity.status).toBe(200);
    expect(node.workerOf(WORKER.token)).toBe(WORKER.id);
    expect(node.workerOf("not a worker token")).toBeUndefined();
  });

  test("the lease holder is the executor holding the run", async () => {
    const runId = await start("hello");
    expect(await node.leaseHolder(runId)).toBeUndefined();

    const acquired = await ports.lease.acquire({
      runId,
      executorId,
      ttlMs: 10_000,
    });
    if (!acquired.ok) throw new Error("lease not acquired");
    expect(await node.leaseHolder(runId)).toBe(executorId);
    await ports.lease.release({ runId, lease: acquired.lease });
  });
});
