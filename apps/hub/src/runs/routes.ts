import { type } from "arktype";
import type { Context, Env, Hono } from "hono";
import { describeRoute, resolver } from "hono-openapi";
import { streamSSE, type SSEStreamingApi } from "hono/streaming";
import { getLogger } from "@corbits-builder/log";
import {
  RunNotFound,
  type Actor,
  type Attachment,
  type RunControl,
  type RunRecord,
} from "@corbits-builder/run-control";
import { RunSteps } from "@corbits-builder/schemas/activity";
import { ConversationEvents } from "@corbits-builder/schemas/conversation";
import { ProjectId } from "@corbits-builder/schemas/project";
import { LiveRunStates } from "@corbits-builder/schemas/project-status";
import type { Database } from "../db/index.ts";
import { createSerialQueue } from "../lib/serial-queue.ts";
import { errorMetadata } from "../request-error.ts";
import type { HubServices } from "../services.ts";
import { actorOf } from "../access/index.ts";
import type { Caller } from "../lib/actor.ts";
import { readConversation, readRunSteps } from "./conversation.ts";
import type { DeltaBus } from "./delta-bus.ts";
import { RequestError } from "../http/errors.ts";
import { body, security } from "../http/route-parts.ts";
import { renderProjectError, renderTenantError } from "../http/refusal.ts";
import { refusalOf } from "./errors.ts";
import { createRunFrames, type StreamMessage } from "./frames.ts";
import { projectOf } from "./labels.ts";
import { liveRunStates } from "./live-states.ts";

const log = getLogger(["corbits-builder", "hub", "runs"]);
const HEARTBEAT_MS = 5_000;
// How often a stream of a coordinator run Core has not started yet looks for its start.
const START_POLL_MS = 1_000;
// The calls of a coordinator run Core has not started yet: none, and it waits for its first message.
const UNSTARTED_STEPS: RunSteps = { status: "pending", steps: [] };
// How long a run may wait for a worker before the stream says it cannot be reached.
const UNROUTABLE_AFTER_MS = 5_000;
const DEFAULT_ATTACHMENT_NAME = "attachment";

const MessagePost = type({
  "+": "reject",
  content: "string",
  "attachments?": type({
    "+": "reject",
    mimeType: "string > 0",
    data: "string",
    "name?": "string > 0",
  }).array(),
});

export type RunRouteDeps = {
  readonly db: Database;
  readonly runs: RunControl;
  readonly deltas: Pick<DeltaBus, "current" | "subscribe">;
  readonly access: Pick<HubServices["access"], "actorFor" | "authorizeProject">;
  readonly coordinators: HubServices["coordinators"];
};

const runActor = (deps: RunRouteDeps, caller: Caller): Promise<Actor> =>
  deps.access.actorFor(caller.id, caller.tenantId);

async function readableProject(
  deps: RunRouteDeps,
  caller: Caller,
  raw: string | undefined,
): Promise<string> {
  const projectId = ProjectId(raw);
  if (projectId instanceof type.errors)
    throw new RequestError(400, "invalid_project_id");
  if (!(await deps.access.authorizeProject(caller.id, projectId, "read")))
    throw new RequestError(403, "forbidden");
  return projectId;
}

/**
 * One person message to a project's coordinator: the message goes to the project's coordinator run
 * now, which it may start or rotate to.
 */
export async function sendPersonMessage(
  deps: RunRouteDeps,
  caller: Caller,
  runId: string,
  message: { content: string; attachments: readonly Attachment[] },
): Promise<{ runId: string; messageId: string }> {
  const actor = await runActor(deps, caller);
  // A coordinator run is known from its project's row before Core starts it on this message.
  const projectId = await deps.coordinators.projectOf(runId);
  if (projectId === undefined) {
    // Any other run the hub started is a specialist, which takes its assignment only; the person
    // speaks to the coordinator.
    await readableRun(deps, caller, actor, runId);
    throw new RequestError(409, "run_not_a_coordinator");
  }
  if (!(await deps.access.authorizeProject(caller.id, projectId, "write")))
    throw new RequestError(403, "forbidden");
  const sent = await deps.coordinators.message(
    actor,
    projectId,
    message.content,
    message.attachments,
  );
  return { runId: sent.runId, messageId: sent.messageId };
}

// A workspace's actor reaches every project's runs, so a run is read only by a person who may read
// its project; to anyone else it is not found.
async function readableRun(
  deps: RunRouteDeps,
  caller: Caller,
  actor: Actor,
  runId: string,
): Promise<RunRecord> {
  const record = await deps.runs.status(actor, runId);
  if (
    !(await deps.access.authorizeProject(caller.id, projectOf(record), "read"))
  )
    throw new RequestError(404, "not_found");
  return record;
}

// The project's coordinator run is opened before Core starts it, on the first message; until then
// Core knows no such run, and only a person who may read the project may follow it.
async function unstartedCoordinator(
  deps: RunRouteDeps,
  caller: Caller,
  runId: string,
): Promise<boolean> {
  const projectId = await deps.coordinators.projectOf(runId);
  return (
    projectId !== undefined &&
    (await deps.coordinators.active(projectId))?.runId === runId &&
    (await deps.access.authorizeProject(caller.id, projectId, "read"))
  );
}

// Where a stream starts: the run's head, or none for the project's coordinator run before its first
// message.
async function streamHead(
  deps: RunRouteDeps,
  caller: Caller,
  actor: Actor,
  runId: string,
): Promise<number | undefined> {
  try {
    return (await readableRun(deps, caller, actor, runId)).head;
  } catch (error) {
    if (
      !(error instanceof RunNotFound) ||
      !(await unstartedCoordinator(deps, caller, runId))
    )
      throw error;
    return undefined;
  }
}

async function writeMessage(
  stream: SSEStreamingApi,
  runId: string,
  message: StreamMessage,
): Promise<void> {
  try {
    if (message.event === "mail")
      await stream.writeSSE({
        event: "mail",
        data: JSON.stringify(message.data),
      });
    else
      await stream.writeSSE({
        event: "run",
        data: JSON.stringify(message.frame),
        ...(message.id === undefined ? {} : { id: message.id }),
      });
  } catch (error) {
    log.error("Run stream {event} write failed for {runId}", {
      event: message.event,
      runId,
      ...errorMetadata(error),
    });
  }
}

/**
 * The run's live frames: its log from where the reader left off (`Last-Event-ID`) or
 * from now, merged with the delta bus's live text, a ping every 5 s, and a `status` frame while no
 * worker has taken the run. A coordinator run the person has not written to yet has no head: its
 * stream waits for the first message to start it and then follows it from its first event.
 */
async function streamRun(
  deps: RunRouteDeps,
  c: Context,
  actor: Actor,
  runId: string,
  head: number | undefined,
): Promise<Response> {
  // `Last-Event-ID: 0` asks for the run from its first event, as a reader that has seen none of it.
  const given = c.req.header("last-event-id");
  const lastId =
    given === undefined || given === "" ? Number.NaN : Number(given);
  const from =
    Number.isInteger(lastId) && lastId >= 0 ? lastId + 1 : (head ?? 0) + 1;
  c.header("Cache-Control", "no-cache");
  c.header("X-Accel-Buffering", "no");
  return streamSSE(c, async (stream) => {
    const abort = new AbortController();
    const signal = c.req.raw.signal;
    const stop = () => abort.abort();
    if (signal.aborted) stop();
    else signal.addEventListener("abort", stop, { once: true });
    const frames = createRunFrames(runId);
    const writes = createSerialQueue();
    const send = (messages: readonly StreamMessage[]) => {
      for (const message of messages)
        void writes.enqueue(() => writeMessage(stream, runId, message));
    };
    const write = (event: string, data: string) =>
      void writes.enqueue(async () => {
        try {
          await stream.writeSSE({ event, data });
        } catch {
          // A reader that left is noticed by the abort.
        }
      });
    const unsubscribe = deps.deltas.subscribe(runId, (partial) =>
      send(frames.fromPartial(partial)),
    );
    let startingSince: number | undefined;
    let routable = true;
    const checkRoutable = async () => {
      let record;
      try {
        record = await deps.runs.status(actor, runId);
      } catch {
        return;
      }
      const now = Date.now();
      startingSince =
        record.waiting === "starting" ? (startingSince ?? now) : undefined;
      const reachable =
        startingSince === undefined ||
        now - startingSince <= UNROUTABLE_AFTER_MS;
      if (reachable === routable) return;
      routable = reachable;
      write("status", JSON.stringify({ routable }));
    };
    const heartbeat = setInterval(() => {
      write("ping", "");
      void checkRoutable();
    }, HEARTBEAT_MS);
    try {
      while (head === undefined && !abort.signal.aborted) {
        try {
          head = (await deps.runs.status(actor, runId)).head;
        } catch (error) {
          if (!(error instanceof RunNotFound)) throw error;
          await new Promise((resolve) => setTimeout(resolve, START_POLL_MS));
        }
      }
      if (abort.signal.aborted) return;
      for await (const event of deps.runs.follow(actor, runId, {
        from,
        signal: abort.signal,
      })) {
        send(frames.fromEvent(event));
      }
      // The run has ended; the reader keeps its stream until it leaves.
      if (!abort.signal.aborted)
        await new Promise<void>((resolve) => {
          abort.signal.addEventListener("abort", () => resolve(), {
            once: true,
          });
        });
    } catch (error) {
      if (!abort.signal.aborted)
        log.error("Run stream follow failed for {runId}", {
          runId,
          ...errorMetadata(error),
        });
    } finally {
      clearInterval(heartbeat);
      unsubscribe();
      signal.removeEventListener("abort", stop);
      await writes.idle();
    }
  });
}

/**
 * The run routes the web reads, mounted under `/api/tenants/:tenantId`: a person's message, a run's
 * stream and steps, the project's conversation and its runs' states.
 */
export function mountRunRoutes<E extends Env>(
  app: Hono<E>,
  deps: RunRouteDeps,
): void {
  app.post(
    "/workflows/runs/:runId/mail",
    describeRoute({
      tags: ["Conversation"],
      operationId: "sendRunMessage",
      description:
        "The signed-in person sends a message, with any attachments, to the project's coordinator. The hub adds the person's standing preferences to a run's first message and the plugin hint after the person's words.",
      security,
      responses: {
        202: { description: "The message was accepted by the run" },
        400: { description: "Invalid message" },
        403: { description: "The person may not write to this project" },
        404: { description: "Run not found" },
        409: { description: "The run is not a project's coordinator" },
        413: { description: "An attachment is too large" },
      },
    }),
    async (c) => {
      try {
        const input = MessagePost(await body(c));
        if (input instanceof type.errors)
          throw new RequestError(400, "invalid_message", {
            issues: input.summary,
          });
        const attachments = (input.attachments ?? []).map(
          (attachment): Attachment => ({
            name: attachment.name ?? DEFAULT_ATTACHMENT_NAME,
            mediaType: attachment.mimeType,
            bytes: new Uint8Array(Buffer.from(attachment.data, "base64")),
          }),
        );
        if (input.content.trim() === "" && attachments.length === 0)
          throw new RequestError(400, "invalid_message");
        const receipt = await sendPersonMessage(
          deps,
          actorOf(c),
          c.req.param("runId"),
          { content: input.content, attachments },
        );
        return c.json(receipt, 202);
      } catch (error) {
        return renderTenantError(c, refusalOf(error, "not_found"));
      }
    },
  );

  app.get(
    "/workflows/runs/:runId/stream",
    describeRoute({
      tags: ["Conversation"],
      operationId: "streamRun",
      description:
        "A run's live frames as server-sent events: `run` frames from its log and its model output as it streams, `mail` when a message reaches it, `status` while no worker can take it, and a `ping` every five seconds.",
      security,
      responses: {
        200: { description: "The run's event stream" },
        404: { description: "Run not found" },
      },
    }),
    async (c) => {
      const runId = c.req.param("runId");
      try {
        const caller = actorOf(c);
        const actor = await runActor(deps, caller);
        return await streamRun(
          deps,
          c,
          actor,
          runId,
          await streamHead(deps, caller, actor, runId),
        );
      } catch (error) {
        return renderTenantError(c, refusalOf(error, "not_found"));
      }
    },
  );

  app.get(
    "/workflows/runs/:runId/steps",
    describeRoute({
      tags: ["Conversation"],
      operationId: "readRunSteps",
      description:
        "Every call a run made, in order, from its saved conversation and the calls its model has finished but not yet saved, with the run's status, its failure, and what blocked it when it was blocked.",
      security,
      responses: {
        200: {
          description: "The run's calls",
          content: { "application/json": { schema: resolver(RunSteps) } },
        },
        404: { description: "Run not found" },
      },
    }),
    async (c) => {
      const caller = actorOf(c);
      const runId = c.req.param("runId");
      try {
        const actor = await runActor(deps, caller);
        await readableRun(deps, caller, actor, runId);
        return c.json(await readRunSteps(deps, actor, runId));
      } catch (error) {
        if (
          error instanceof RunNotFound &&
          (await unstartedCoordinator(deps, caller, runId))
        )
          return c.json(UNSTARTED_STEPS);
        return renderTenantError(c, refusalOf(error, "not_found"));
      }
    },
  );

  app.get(
    "/projects/:projectId/conversation/events",
    describeRoute({
      tags: ["Conversation"],
      operationId: "readProjectConversationEvents",
      description:
        "The project's conversation. runId is the active coordinator run, or null while none is active; events are its run events as the web reads them (awaited and received signals, timers, its end). turns are the person's thread across every coordinator run of the project, oldest first; threads are each specialist run's assignment and result; questions are every question put to the person, oldest first, each with its status.",
      security,
      responses: {
        200: {
          description: "The project's conversation",
          content: {
            "application/json": { schema: resolver(ConversationEvents) },
          },
        },
        400: { description: "Invalid project" },
        403: { description: "Project read refused" },
      },
    }),
    async (c) => {
      c.header("cache-control", "no-store");
      try {
        const caller = actorOf(c);
        const projectId = await readableProject(
          deps,
          caller,
          c.req.param("projectId"),
        );
        const actor = await runActor(deps, caller);
        return c.json(await readConversation(deps, actor, projectId));
      } catch (error) {
        return renderProjectError(c, refusalOf(error, "project_not_found"));
      }
    },
  );

  app.get(
    "/projects/:projectId/run-states",
    describeRoute({
      tags: ["Projects"],
      operationId: "readProjectRunStates",
      description:
        "Each live run of the project and what it waits on: working, idle (waiting for a message), approval (waiting on the person's approval), question (waiting on the person's answer) or starting (no worker has taken it yet).",
      security,
      responses: {
        200: {
          description: "The project's live runs and their states",
          content: { "application/json": { schema: resolver(LiveRunStates) } },
        },
        400: { description: "Invalid project" },
        403: { description: "Project read refused" },
      },
    }),
    async (c) => {
      try {
        const caller = actorOf(c);
        const projectId = await readableProject(
          deps,
          caller,
          c.req.param("projectId"),
        );
        const actor = await runActor(deps, caller);
        return c.json(await liveRunStates(deps, actor, projectId));
      } catch (error) {
        return renderProjectError(c, refusalOf(error, "project_not_found"));
      }
    },
  );
}
