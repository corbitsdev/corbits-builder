import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { bundleFiles } from "@corbits-builder/schemas/app-files";
import {
  AppBundle,
  MATERIAL_KIND,
  type UserManual,
} from "@corbits-builder/schemas/artifact";
import {
  clippedTurnText,
  coordinatorQuestions,
  deliveredText,
  GivenQuestionAnswer,
  type ConversationEvents,
} from "@corbits-builder/schemas/conversation";
import type { ProjectStage } from "@corbits-builder/schemas/project";
import type { ProjectStatus } from "@corbits-builder/schemas/project-status";
import { type } from "arktype";
import { json, readJsonBody, refuse, type Router } from "../auth/router.ts";
import type { ProjectRecord } from "../db/store.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { unhandled, type ProjectEvent, type Stamped } from "./project.ts";
import type { RecordEntry } from "./project-types.ts";
import type { Session } from "./session.ts";
import {
  materialName,
  safeMkdirInside,
  safeReadInside,
  safeRemoveInside,
  safeWriteInside,
} from "./shared.ts";
import { materialContent } from "./transfer.ts";
import { WORDING } from "./wording.ts";

export type Log = readonly Stamped<ProjectEvent>[];
export type RouteHandler = (
  request: Request,
  params: Record<string, string>,
  url: URL,
) => Promise<Response>;

export type RouteContext = {
  guarded: (handler: RouteHandler) => RouteHandler;
  withRecord: (
    handler: (
      record: ProjectRecord,
      request: Request,
      url: URL,
      params: Record<string, string>,
    ) => Promise<Response>,
  ) => RouteHandler;
  withSession: (
    handler: (
      session: Session,
      request: Request,
      url: URL,
      params: Record<string, string>,
    ) => Promise<Response>,
  ) => RouteHandler;
  changes: (handler: RouteHandler) => RouteHandler;
  record: (tenantId: string, projectId: string) => ProjectRecord;
  open: (record: ProjectRecord) => Promise<Session>;
  log: (record: ProjectRecord) => Promise<Log>;
  runningAgents: (record: ProjectRecord) => Promise<number>;
};

const GRANT_URL =
  /(https?:\/\/(?:127\.0\.0\.1|localhost):\d+\/)[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;
// Any file is taken: agents read it with their shell. One upload is one request, and Bun refuses a
// request body over 128 MiB (its default maxRequestBodySize).
// The few MiB left are the form's own. The count is no storage limit, so it is set out of the way.
const MATERIAL_BYTES = 120 * 1024 * 1024;
const MATERIALS = {
  mimeTypes: ["*/*"],
  maxFiles: 1000,
  maxFileBytes: MATERIAL_BYTES,
  maxTotalBytes: MATERIAL_BYTES,
};
const PICTURE_REF =
  /!\[[^\]]*\]\(\s*<?([^)\s>]+)>?(?:\s+"[^"]*")?\s*\)|<img\b[^>]*\bsrc=["']([^"']+)/g;

const PlainRecord = type
  .Record("string", "unknown")
  .narrow((value) => !Array.isArray(value));

const AnswerBody = type({
  signalName: "string > 0",
  answer: "unknown",
});

const MailBody = type({
  content: "string",
});

// The coder's checklist and manual, at the app folder's root and in its docs.
export const ACCEPTANCE = "ACCEPTANCE.md";
export const MANUAL = "docs/USER-MANUAL.md";

const projectIdOfRun = (runId: string) =>
  runId.startsWith("run-") ? runId.slice(4) : runId;
const ms = (iso: string) => Date.parse(iso);

export const runIdOf = (projectId: string) => `run-${projectId}`;

const isAppWorkflow = (workflow: string) => {
  const installed = CATALOG.packages.get(workflow);
  return (
    installed !== undefined &&
    "agent" in installed &&
    installed.agent.workspace?.kind === "app"
  );
};

export function projectStage(
  record: ProjectRecord,
  changes: readonly RecordEntry[],
): ProjectStage {
  if (record.shippedAt) return "shipped";
  const building = changes.some(
    ({ change }) =>
      (change.type === "artifact.filed" && change.kind === "app") ||
      (change.type === "run.started" &&
        (isAppWorkflow(change.run.workflow) || change.run.kind === "app")),
  );
  return building ? "building" : "idea";
}

export function redactGrantUrls(text: string): string {
  return text.replace(GRANT_URL, "$1[redacted]");
}

function redactRunPayload(value: unknown): unknown {
  const record = PlainRecord(value);
  if (record instanceof type.errors) return value;
  let redacted = record;
  if (typeof record["lastActivity"] === "string")
    redacted = {
      ...redacted,
      lastActivity: redactGrantUrls(record["lastActivity"]),
    };
  if (typeof record["text"] === "string")
    redacted = { ...redacted, text: redactGrantUrls(record["text"]) };
  return redacted;
}

/** A file of the project's app as it stands in the app folder, else as the app was last saved. */
export async function appFile(
  session: Session,
  path: string,
): Promise<Uint8Array | undefined> {
  const live = await safeReadInside(join(session.project.root, "app"), path);
  if (live !== undefined) return live;
  const app = session.project.artifact("app");
  const read = app && (await session.project.content(app));
  if (!read) return undefined;
  const data = bundleFiles(AppBundle.assert(JSON.parse(read.content)))[path];
  return typeof data === "string" ? new TextEncoder().encode(data) : data;
}

/** The manual's pictures under docs/manual/, keyed as the manual names them, as data URLs. */
export async function manualPictures(
  session: Session,
  markdown: string,
): Promise<UserManual["pictures"]> {
  const pictures: UserManual["pictures"] = {};
  const manualRoot = join(session.project.root, "app", "docs", "manual");
  for (const [, link, img] of markdown.matchAll(PICTURE_REF)) {
    let ref: string;
    try {
      ref = decodeURIComponent(link ?? img ?? "");
    } catch {
      continue;
    }
    const mimeType = Bun.file(ref).type;
    if (
      !ref.startsWith("manual/") ||
      ref.includes("\0") ||
      ref.includes("\\") ||
      ref.split("/").includes("..") ||
      !mimeType.startsWith("image/")
    )
      continue;
    const liveBytes = await safeReadInside(
      manualRoot,
      ref.slice("manual/".length),
    );
    const bytes = liveBytes ?? (await appFile(session, `docs/${ref}`));
    if (bytes)
      pictures[ref] =
        `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;
  }
  return pictures;
}

/** Shared predicate for whether the project is actively working (unhandled coordinator inputs or running specialists). */
export function isProjectWorking(log: Log, runningAgents: number): boolean {
  return unhandled(log).length > 0 || runningAgents > 0;
}

// Agents are Builder's own work, so the person sees one Builder at work while any of them runs.
export const atWork = (session: Session): boolean =>
  isProjectWorking(session.project.history(), session.working().length);

/** Derives the coordinator run-state pill from a live session. */
export function runStateOf(session: Session): "working" | "question" | "idle" {
  if (atWork(session)) return "working";
  if (session.project.openQuestions().length > 0) return "question";
  return "idle";
}

const isInput = (event: Log[number]) =>
  event.type === "note" ||
  (event.type === "message" && event.from === "person");

/** The project log formatted as run events for the web interface to read questions and parks from. */
function runEvents(log: Log): ConversationEvents["events"] {
  const open = new Set<number>();
  return log.flatMap((event): ConversationEvents["events"] => {
    const seq = event.seq;
    if (isInput(event)) {
      open.add(seq);
      return open.size === 1
        ? [{ seq, type: "StepStarted", body: { stepId: "turn" } }]
        : [];
    }
    switch (event.type) {
      case "handled":
        open.delete(event.of);
        return open.size === 0
          ? [
              {
                seq,
                type: "SignalAwaited",
                body: {
                  stepId: "turn",
                  signalName: `input-${String(seq)}`,
                  at: event.at,
                  parkKind: "input",
                },
              },
            ]
          : [];
      case "question":
        return [
          {
            seq,
            type: "SignalAwaited",
            body: {
              stepId: `ask-${event.question.id}`,
              signalName: event.question.id,
              at: event.at,
              parkKind: "question",
              question: event.question.asked,
            },
          },
        ];
      case "answer":
        return [
          {
            seq,
            type: "SignalReceived",
            body: { signalName: event.id, payload: event.answer },
          },
        ];
      case "error":
        return [
          {
            seq,
            type: "StepFailed",
            body: { stepId: "turn", message: event.text },
          },
        ];
      default:
        return [];
    }
  });
}

export function conversation(
  record: ProjectRecord,
  log: Log,
): ConversationEvents {
  const events = runEvents(log);
  return {
    runId: record.status === "active" ? runIdOf(record.projectId) : null,
    events,
    turns: log.flatMap((event) =>
      event.type === "message" && event.text.trim() !== ""
        ? [
            {
              role:
                event.from === "person"
                  ? ("person" as const)
                  : ("assistant" as const),
              text: clippedTurnText(event.text),
              at: ms(event.at),
            },
          ]
        : [],
    ),
    questions: coordinatorQuestions(events, record.status === "active"),
  };
}

function appStatus(
  live: Awaited<ReturnType<Session["preview"]["state"]>>,
): ProjectStatus["app"] {
  if (live.state === "running") return { state: "running" };
  if (live.state === "starting") return { state: "starting" };
  if (live.state === "failed")
    return { state: "failed", ...(live.error ? { reason: live.error } : {}) };
  return { state: "not_started" };
}

export async function status(session: Session): Promise<ProjectStatus> {
  const busy = atWork(session);
  const asking = session.project.openQuestions().length > 0;
  const live = await session.preview.state();
  const app = appStatus(live);
  let now: string = WORDING.now.idle;
  if (busy) now = WORDING.now.working;
  else if (asking) now = WORDING.now.question;
  return {
    working: busy ? [{ role: "coordinator", state: "working" as const }] : [],
    now,
    ...(asking && !busy ? { waiting: { kind: "reply" as const } } : {}),
    app,
    next: asking
      ? { text: WORDING.next.question, action: "reply" }
      : { text: WORDING.next.reply, action: "reply" },
  };
}

/** A server-sent event stream that lives until the browser goes. */
function eventStream(
  request: Request,
  start: (send: (event: string, data: unknown) => void) => () => void,
): Response {
  const encoder = new TextEncoder();
  let stop = () => {};
  let closed = false;
  const close = () => {
    if (closed) return;
    closed = true;
    stop();
  };
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      const send = (event: string, data: unknown) => {
        if (closed) return;
        try {
          controller.enqueue(
            encoder.encode(
              `event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
            ),
          );
        } catch {
          close();
        }
      };
      stop = start(send);
      const onAbort = () => {
        if (closed) return;
        close();
        try {
          controller.close();
        } catch {
          // Stream was already closed or errored.
        }
      };
      if (request.signal.aborted) onAbort();
      else request.signal.addEventListener("abort", onAbort, { once: true });
    },
    cancel() {
      close();
    },
  });
  return new Response(body, {
    headers: {
      "content-type": "text/event-stream",
      "cache-control": "no-store",
      connection: "keep-alive",
    },
  });
}

export function mountMaterialAndAnswerRoutes(
  router: Router,
  prefix: string,
  ctx: RouteContext,
) {
  router.get(
    `${prefix}/materials/accepted`,
    ctx.withRecord(async () => json(MATERIALS)),
  );
  router.post(
    `${prefix}/materials`,
    ctx.changes(
      ctx.withSession(async (session, request) => {
        const form = await request.formData();
        const rawMessage = form.get("message");
        const message = typeof rawMessage === "string" ? rawMessage.trim() : "";
        const files = form
          .getAll("file")
          .filter(
            (entry): entry is Exclude<typeof entry, string> =>
              typeof entry !== "string",
          );
        if (files.length === 0)
          return refuse(400, "material_missing", "Pick a file to attach.");
        if (
          files.reduce((total, file) => total + file.size, 0) > MATERIAL_BYTES
        )
          return refuse(
            413,
            "oversize_total",
            `Files sent at once can add up to ${String(MATERIAL_BYTES / 1024 / 1024)} MiB.`,
          );
        const workspace = join(
          session.project.root,
          "coordinator",
          "workspace",
        );
        await mkdir(workspace, { recursive: true });
        const inputs = await safeMkdirInside(workspace, "inputs");
        const saved = [];
        const names = [];
        for (const file of files) {
          const name = materialName(file.name);
          const bytes = new Uint8Array(await file.arrayBuffer());
          await safeWriteInside(inputs, name, bytes);
          saved.push(
            await session.project.file({
              kind: MATERIAL_KIND,
              title: name,
              content: materialContent(bytes, file.type),
            }),
          );
          names.push(`inputs/${name}`);
        }
        await session.tell(
          [WORDING.materialNote(names), message]
            .filter((line) => line !== "")
            .join("\n"),
        );
        return json({ materials: saved });
      }),
    ),
  );
  // Main's removeMaterial: the file leaves the project and the coordinator's folder, and the
  // coordinator hears it; its saved versions stay.
  router.delete(
    `${prefix}/materials/:artifactId`,
    ctx.changes(
      ctx.withSession(async (session, _request, _url, { artifactId = "" }) => {
        const material = session.project.data.artifacts.find(
          (artifact) =>
            artifact.artifactId === artifactId &&
            artifact.kind === MATERIAL_KIND,
        );
        if (!material)
          return refuse(404, "material_not_found", "No such attached file.");
        await session.project.record({ type: "artifact.removed", artifactId });
        const workspace = join(
          session.project.root,
          "coordinator",
          "workspace",
        );
        await safeRemoveInside(workspace, join("inputs", material.title));
        await safeRemoveInside(
          workspace,
          join(".inputs", "files", material.title),
        );
        await session.note(WORDING.materialRemoved(`inputs/${material.title}`));
        return json({ artifactId, title: material.title, told: true });
      }),
    ),
  );
  router.post(
    `${prefix}/answers`,
    ctx.changes(
      ctx.withSession(async (session, request) => {
        const body = AnswerBody(await readJsonBody(request));
        if (body instanceof type.errors)
          return refuse(400, "invalid_answer", body.summary);
        const given = GivenQuestionAnswer(body.answer);
        if (given instanceof type.errors)
          return refuse(400, "invalid_answer", given.summary);
        await session.answer(body.signalName, given);
        return json({ signalName: body.signalName });
      }),
    ),
  );
}

/** Derives `/workflows/runs/:runId/steps` status from the same working/question source of truth as `/run-states`. */
export function stepRunStatus(
  record: ProjectRecord,
  log: Log,
  runningAgents = 0,
): { status: string; error?: string } {
  if (record.status === "archived") return { status: "completed" };
  if (isProjectWorking(log, runningAgents)) return { status: "running" };
  const lastInputSeq = log.findLast((event) => isInput(event))?.seq ?? 0;
  const lastError = log.findLast(
    (event): event is Stamped<Extract<ProjectEvent, { type: "error" }>> =>
      event.type === "error" && event.seq > lastInputSeq,
  );
  if (lastError) {
    const error = redactGrantUrls(lastError.text).trim();
    return error !== "" ? { status: "failed", error } : { status: "failed" };
  }
  const answered = new Set(
    log.flatMap((event) => (event.type === "answer" ? [event.id] : [])),
  );
  return log.some(
    (event) => event.type === "question" && !answered.has(event.question.id),
  )
    ? { status: "waiting" }
    : { status: "idle" };
}

async function pendingApprovals(
  router: Router,
  ctx: RouteContext,
  tenantId: string,
) {
  const projects =
    router.store?.state.projects.filter(
      (project) => project.tenantId === tenantId && project.status === "active",
    ) ?? [];
  const lists = await Promise.all(
    projects.map(async (record) => {
      const log = await ctx.log(record);
      const answered = new Set(
        log.flatMap((event) => (event.type === "answer" ? [event.id] : [])),
      );
      return log.flatMap((event) => {
        if (event.type !== "question" || answered.has(event.question.id))
          return [];
        const { id, asked } = event.question;
        const isScreen = "plugin" in asked;
        return [
          {
            id,
            anchorRunId: runIdOf(record.projectId),
            status: "pending",
            toolDefinition: isScreen
              ? {
                  name: `${asked.plugin}.${asked.action}`,
                  plugin: asked.plugin,
                  action: asked.action,
                }
              : { name: "question" },
            toolArguments: isScreen
              ? { projectId: record.projectId, input: asked.input }
              : { projectId: record.projectId, questions: asked.questions },
            createdAt: event.at,
          },
        ];
      });
    }),
  );
  return lists.flat();
}

export function mountRunRoutes(router: Router, ctx: RouteContext) {
  router.get(
    "/api/tenants/:tenantId/approvals",
    ctx.guarded(async (_request, params) =>
      json({
        data: await pendingApprovals(router, ctx, params["tenantId"] ?? ""),
      }),
    ),
  );
  const R = "/api/tenants/:tenantId/workflows/runs/:runId";
  const runRecord = (params: Record<string, string>) =>
    ctx.record(params["tenantId"] ?? "", projectIdOfRun(params["runId"] ?? ""));
  router.post(
    `${R}/mail`,
    ctx.changes(
      ctx.guarded(async (request, params) => {
        const body = MailBody(await readJsonBody(request));
        if (body instanceof type.errors)
          return refuse(400, "invalid_message", body.summary);
        const text = deliveredText(body.content);
        if (text === "")
          return refuse(400, "empty_message", "The message is empty.");
        const session = await ctx.open(runRecord(params));
        await session.tell(text);
        return json(
          {
            runId: params["runId"],
            address: params["runId"],
            messageId: crypto.randomUUID(),
          },
          202,
        );
      }),
    ),
  );
  router.get(
    `${R}/steps`,
    ctx.guarded(async (_request, params) => {
      const record = runRecord(params);
      const [log, runningAgents] = await Promise.all([
        ctx.log(record),
        ctx.runningAgents(record),
      ]);
      const results = new Map(
        log.flatMap((event) =>
          event.type === "shell-done" ? [[event.id, event] as const] : [],
        ),
      );
      const steps = log.flatMap((event) => {
        if (event.type !== "shell") return [];
        const done = results.get(event.id);
        return [
          {
            callId: event.id,
            name: "shell",
            arguments: { command: redactGrantUrls(event.command) },
            at: ms(event.at),
            ...(done
              ? {
                  result: {
                    content: redactGrantUrls(
                      `exit code ${String(done.code)}\n${done.output}`,
                    ).slice(-8000),
                    isError: done.code !== 0,
                  },
                }
              : {}),
          },
        ];
      });
      const run = stepRunStatus(record, log, runningAgents);
      return json({
        status: run.status,
        ...(run.error !== undefined ? { error: run.error } : {}),
        steps,
      });
    }),
  );
  router.get(
    `${R}/stream`,
    ctx.guarded(async (request, params) => {
      const session = await ctx.open(runRecord(params));
      return eventStream(request, (send) => {
        const unsubscribe = session.project.subscribe((heard) => {
          if ("run" in heard) send("run", redactRunPayload(heard.run));
          else send("mail", { id: String(heard.kept.seq), direction: "in" });
        });
        const ping = setInterval(() => send("ping", {}), 5000);
        return () => {
          clearInterval(ping);
          unsubscribe();
        };
      });
    }),
  );
}
