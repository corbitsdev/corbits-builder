import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { actionSteps } from "@corbits-builder/plan";
import { bundleFiles } from "@corbits-builder/schemas/app-files";
import {
  AppBundle,
  isDocumentKind,
  type UserManual,
} from "@corbits-builder/schemas/artifact";
import {
  AnswerQuestionBody,
  clippedTurnText,
  ConversationQuestion,
  deliveredText,
  maxConversationTurns,
  SendMessageBody,
  type ActiveRun,
  type ConversationStatus,
  type PendingDocumentApproval,
  type ProjectConversation,
  type QuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import {
  documentSection,
  firstSection,
  inShort,
  stripFrontmatter,
} from "@corbits-builder/schemas/in-short";
import type {
  ApprovalGates,
  PlanViewStep,
} from "@corbits-builder/schemas/plan";
import type { ProjectStage } from "@corbits-builder/schemas/project";
import { type } from "arktype";
import { json, readJsonBody, refuse, type Router } from "../auth/router.ts";
import type { Core } from "../core/runtime.ts";
import type { ProjectRecord } from "../db/store.ts";
import { approvalWaits } from "../plugins/facts.ts";
import {
  artifactReader,
  FILE_KIND,
  findArtifact,
  wakingUnhandled,
  type ArtifactReader,
  type AttachedFile,
  type ProjectData,
  type ProjectEvent,
  type RunRecord,
  type Stamped,
} from "./project.ts";
import { isAppWorkflow, type Session } from "./session.ts";
import {
  materialName,
  safeMkdirInside,
  safeReadInside,
  safeRemoveInside,
  safeWriteInside,
} from "./shared.ts";
import { WORDING } from "./wording.ts";

export type Log = readonly Stamped<ProjectEvent>[];
export type RouteHandler = (
  request: Request,
  params: Record<string, string>,
  url: URL,
) => Promise<Response>;

export type ConversationSnapshot = {
  record: ProjectRecord;
  log: Log;
  data: ProjectData;
  planSteps: readonly PlanViewStep[];
  approvalGates: ApprovalGates;
  runningRuns: readonly RunRecord[];
  handoffWorking?: boolean;
};

export type RouteContext = {
  core: () => Core;
  projectRoot: (projectId: string) => string;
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
  log: (record: ProjectRecord) => Promise<Log>;
  runningAgents: (record: ProjectRecord) => Promise<number>;
  conversationSnapshot: (
    record: ProjectRecord,
    request: Request,
  ) => Promise<ConversationSnapshot>;
};

type SendSse = (event: string, data: unknown, id?: string) => void;

const DESIGN_KINDS = new Set(["design", "design_option"]);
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
const APPROVAL_SUMMARY_LIMIT = 1200;

// The coder's checklist and manual, at the app folder's root and in its docs.
export const ACCEPTANCE = "ACCEPTANCE.md";
export const MANUAL = "docs/USER-MANUAL.md";

function ms(iso: string) {
  return Date.parse(iso);
}

export function projectStage(
  record: ProjectRecord,
  data: ProjectData,
): ProjectStage {
  if (record.shippedAt) return "shipped";
  const building =
    data.artifacts.some((artifact) => artifact.kind === "app") ||
    data.runs.some((run) => isAppWorkflow(run.workflow) || run.kind === "app");
  return building ? "building" : "idea";
}

export function redactGrantUrls(text: string): string {
  return text.replace(GRANT_URL, "$1[redacted]");
}

/** A file of the project's app as it stands in the app folder, else as the app was last saved. */
export async function appFile(
  read: ArtifactReader,
  root: string,
  data: ProjectData,
  path: string,
): Promise<Uint8Array | undefined> {
  const live = await safeReadInside(join(root, "app"), path);
  if (live !== undefined) return live;
  const app = findArtifact(data, "app");
  const saved = app && (await read(app));
  if (!saved) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(saved.content);
  } catch {
    return undefined;
  }
  const bundle = AppBundle(parsed);
  if (bundle instanceof type.errors) return undefined;
  const file = bundleFiles(bundle)[path];
  return typeof file === "string" ? new TextEncoder().encode(file) : file;
}

/** The manual's pictures under docs/manual/, keyed as the manual names them, as data URLs. */
export async function manualPictures(
  read: ArtifactReader,
  root: string,
  data: ProjectData,
  markdown: string,
): Promise<UserManual["pictures"]> {
  const pictures: UserManual["pictures"] = {};
  const manualRoot = join(root, "app", "docs", "manual");
  for (const [, link, img] of markdown.matchAll(PICTURE_REF)) {
    let ref: string;
    let mimeType: string;
    try {
      ref = decodeURIComponent(link ?? img ?? "");
      // Bun.file throws ENAMETOOLONG on refs past PATH_MAX, such as inline data URIs.
      mimeType = Bun.file(ref).type;
    } catch {
      continue;
    }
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
    const bytes = liveBytes ?? (await appFile(read, root, data, `docs/${ref}`));
    if (bytes)
      pictures[ref] =
        `data:${mimeType};base64,${Buffer.from(bytes).toString("base64")}`;
  }
  return pictures;
}

// Agents are Builder's own work, so the person sees one Builder at work while any of them runs.
export function atWork(session: Session): boolean {
  return session.project.working() || session.working().length > 0;
}

function isWakingInput(event: Log[number]) {
  return (
    (event.type === "note" && event.wakes !== false) ||
    (event.type === "message" && event.from === "person")
  );
}

function gatedDocumentKinds(
  steps: readonly PlanViewStep[],
  approvalGates: ApprovalGates,
): Set<string> {
  const kinds = new Set<string>();
  for (const step of actionSteps(steps)) {
    if (
      step.finished ||
      step.state === "running" ||
      step.approval === undefined
    )
      continue;
    if (!approvalWaits(step.approval, approvalGates)) continue;
    for (const kind of step.approval.of) kinds.add(kind);
  }
  return kinds;
}

function trimSummaryTail(text: string): string {
  let end = text.length;
  while (end > 0) {
    const ch = text[end - 1];
    if (
      ch === " " ||
      ch === "\t" ||
      ch === "\n" ||
      ch === "\r" ||
      ch === "," ||
      ch === ";" ||
      ch === ":"
    ) {
      end -= 1;
    } else {
      break;
    }
  }
  return text.slice(0, end);
}

function clipMarkdownSummary(markdown: string): string {
  if (markdown.length <= APPROVAL_SUMMARY_LIMIT) return markdown;
  const maxUnits = (APPROVAL_SUMMARY_LIMIT + 1) * 2;
  const chars = Array.from(markdown.slice(0, maxUnits));
  if (chars.length <= APPROVAL_SUMMARY_LIMIT && markdown.length <= maxUnits) {
    return markdown;
  }
  const clipped = chars.slice(0, APPROVAL_SUMMARY_LIMIT - 1).join("");
  const minBoundary = Math.floor(clipped.length / 2);
  const lineBreak = clipped.lastIndexOf("\n");
  const wordBreak = clipped.lastIndexOf(" ");
  const cut =
    lineBreak >= minBoundary
      ? clipped.slice(0, lineBreak)
      : wordBreak >= minBoundary
        ? clipped.slice(0, wordBreak)
        : clipped;
  const head = trimSummaryTail(cut);
  return `${head === "" ? clipped : head}…`;
}

/** Extracts the concise Markdown summary (`## In short`, `## Summary`, or first section) for approval cards. */
export function approvalDocumentSummary(content: string): string | undefined {
  const body = stripFrontmatter(content);
  const section =
    inShort(body) ?? documentSection(body, "Summary") ?? firstSection(body);
  if (section === undefined || section === "") return undefined;
  return clipMarkdownSummary(section);
}

async function pendingApprovalSummary(
  read: ArtifactReader,
  data: ProjectData,
  pending: PendingDocumentApproval,
): Promise<string | undefined> {
  const artifact = findArtifact(data, pending.artifactId);
  if (!artifact) return undefined;
  try {
    const saved = await read(artifact, pending.version);
    if (!saved) return undefined;
    return approvalDocumentSummary(saved.content);
  } catch {
    return undefined;
  }
}

/** Derives the latest written document awaiting its one approval, at its current version. */
export function pendingDocumentApproval(
  data: ProjectData,
  steps: readonly PlanViewStep[],
  approvalGates: ApprovalGates,
): PendingDocumentApproval | null {
  const gated = gatedDocumentKinds(steps, approvalGates);
  // Once an app exists every ungated document is past history, the user manual written after it
  // included. Before that, one first written before the latest approval or design is one the project
  // has moved past; one first written after them is new work the person still approves.
  const buildStarted =
    data.artifacts.some(({ kind }) => kind === "app") ||
    data.runs.some(({ kind }) => kind === "app");
  let movedOnAt = "";
  for (const artifact of data.artifacts) {
    const at = DESIGN_KINDS.has(artifact.kind)
      ? artifact.versions.at(-1)?.filedAt
      : isDocumentKind(artifact.kind) && artifact.kind !== FILE_KIND
        ? artifact.approvedAt
        : undefined;
    if (at !== undefined && at > movedOnAt) movedOnAt = at;
  }
  for (const run of data.runs) {
    if (
      run.kind !== undefined &&
      DESIGN_KINDS.has(run.kind) &&
      run.startedAt > movedOnAt
    )
      movedOnAt = run.startedAt;
  }
  let latestPending:
    | { filedAt: string; item: PendingDocumentApproval }
    | undefined;
  for (const artifact of data.artifacts) {
    if (!isDocumentKind(artifact.kind) || artifact.kind === FILE_KIND) continue;
    const latest = artifact.versions.at(-1);
    if (!latest || artifact.approvedVersion !== undefined) continue;
    const isGated = gated.has(artifact.kind);
    const firstFiledAt = artifact.versions[0]?.filedAt ?? latest.filedAt;
    if (!isGated && (buildStarted || firstFiledAt < movedOnAt)) continue;
    const takesPrecedence =
      latestPending === undefined ||
      (isGated && !latestPending.item.gated) ||
      (isGated === latestPending.item.gated &&
        latest.filedAt >= latestPending.filedAt);
    if (takesPrecedence) {
      latestPending = {
        filedAt: latest.filedAt,
        item: {
          artifactId: artifact.artifactId,
          kind: artifact.kind,
          title: artifact.title,
          version: latest.version,
          gated: isGated,
        },
      };
    }
  }
  return latestPending?.item ?? null;
}

function projectQuestions(log: Log, active: boolean): ConversationQuestion[] {
  const answers = new Map<string, { answer: QuestionAnswer; at: string }>();
  const withdrawn = new Set<string>();
  for (const event of log) {
    if (event.type === "answer" && !answers.has(event.id)) {
      answers.set(event.id, { answer: event.answer, at: event.at });
    } else if (event.type === "question-withdrawn") {
      withdrawn.add(event.id);
    }
  }
  return log.flatMap((event): ConversationQuestion[] => {
    if (event.type !== "question") return [];
    const { id: questionId, asked } = event.question;
    const answered = answers.get(questionId);
    if (answered !== undefined) {
      const parsed = ConversationQuestion({
        questionId,
        seq: event.seq,
        at: event.at,
        asked,
        status: "answered",
        answer: answered.answer,
        answeredAt: answered.at,
      });
      if (!(parsed instanceof type.errors)) return [parsed];
    }
    const status =
      active && answered === undefined && !withdrawn.has(questionId)
        ? "open"
        : "withdrawn";
    const entry = ConversationQuestion({
      questionId,
      seq: event.seq,
      at: event.at,
      asked,
      status,
    });
    return entry instanceof type.errors ? [] : [entry];
  });
}

function deriveStatus(
  active: boolean,
  log: Log,
  hasOpenQuestion: boolean,
  runningRuns: readonly RunRecord[],
  handoffWorking = false,
): {
  status: ConversationStatus;
  activeRun: ActiveRun | null;
  error?: string;
  errorCode?: string;
} {
  const waking = wakingUnhandled(log);
  if (active && (waking[0] !== undefined || handoffWorking)) {
    return {
      status: "working",
      activeRun: {
        runId: "coordinator",
        role: "coordinator",
        startedAt: waking[0]?.at ?? log.at(-1)?.at ?? new Date().toISOString(),
      },
    };
  }
  const activeAgent = active ? runningRuns[0] : undefined;
  if (activeAgent !== undefined) {
    return {
      status: "working",
      activeRun: {
        runId: activeAgent.runId,
        role: activeAgent.role,
        startedAt: activeAgent.startedAt,
      },
    };
  }
  if (hasOpenQuestion) return { status: "question", activeRun: null };
  const lastInputSeq = log.findLast((event) => isWakingInput(event))?.seq ?? 0;
  const lastError = log.findLast(
    (event): event is Stamped<Extract<ProjectEvent, { type: "error" }>> =>
      event.type === "error" && event.seq > lastInputSeq,
  );
  if (lastError) {
    const error = redactGrantUrls(lastError.text).trim();
    const errorCode = lastError.code?.trim() ?? "";
    return {
      status: "error",
      activeRun: null,
      ...(error !== "" ? { error } : {}),
      ...(errorCode !== "" ? { errorCode } : {}),
    };
  }
  return { status: "idle", activeRun: null };
}

/** Projects Core-native conversation state directly from project log and durable records. */
export function projectConversation(
  snapshot: ConversationSnapshot,
): ProjectConversation {
  const {
    record,
    log,
    data,
    planSteps,
    approvalGates,
    runningRuns,
    handoffWorking,
  } = snapshot;
  const active = record.status === "active";
  const messages = log
    .flatMap<ProjectConversation["messages"][number]>((event) => {
      if (event.type !== "message" || event.text.trim() === "") return [];
      return [
        {
          seq: event.seq,
          role: event.from === "person" ? "person" : "assistant",
          text: clippedTurnText(event.text),
          at: event.at,
        },
      ];
    })
    .slice(-maxConversationTurns);
  const questions = projectQuestions(log, active);
  const hasOpenQuestion = questions.some((q) => q.status === "open");
  const current = deriveStatus(
    active,
    log,
    hasOpenQuestion,
    runningRuns,
    handoffWorking === true,
  );
  return {
    messages,
    questions,
    pendingDocumentApproval: pendingDocumentApproval(
      data,
      planSteps,
      approvalGates,
    ),
    status: current.status,
    activeRun: current.activeRun,
    seq: log.at(-1)?.seq ?? 0,
    ...(current.error !== undefined ? { error: current.error } : {}),
    ...(current.errorCode !== undefined
      ? { errorCode: current.errorCode }
      : {}),
  };
}

/** Derives `/projects/:id/steps` status from the same waking/question source of truth as `/conversation`. */
export function stepRunStatus(
  record: ProjectRecord,
  log: Log,
  runningAgents = 0,
): { status: string; error?: string } {
  if (record.status === "archived") return { status: "completed" };
  if (wakingUnhandled(log).length > 0 || runningAgents > 0)
    return { status: "running" };
  const lastInputSeq = log.findLast((event) => isWakingInput(event))?.seq ?? 0;
  const lastError = log.findLast(
    (event): event is Stamped<Extract<ProjectEvent, { type: "error" }>> =>
      event.type === "error" && event.seq > lastInputSeq,
  );
  if (lastError) {
    const error = redactGrantUrls(lastError.text).trim();
    return error !== "" ? { status: "failed", error } : { status: "failed" };
  }
  const closed = new Set(
    log.flatMap((event) =>
      event.type === "answer" || event.type === "question-withdrawn"
        ? [event.id]
        : [],
    ),
  );
  return log.some(
    (event) => event.type === "question" && !closed.has(event.question.id),
  )
    ? { status: "waiting" }
    : { status: "idle" };
}

/** A server-sent event stream that lives until the browser goes. */
function eventStream(
  request: Request,
  start: (send: SendSse) => () => void,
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
      const send: SendSse = (event, data, id) => {
        if (closed) return;
        try {
          const idLine = id !== undefined ? `id: ${id}\n` : "";
          controller.enqueue(
            encoder.encode(
              `${idLine}event: ${event}\ndata: ${JSON.stringify(data)}\n\n`,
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

function parseLastEventId(request: Request, url: URL): number | undefined {
  const raw =
    request.headers.get("last-event-id") ?? url.searchParams.get("lastEventId");
  if (raw === null || raw.trim() === "") return undefined;
  const parsed = Number(raw);
  return Number.isInteger(parsed) && parsed >= 0 ? parsed : undefined;
}

/** Derives the live conversation status from an open session. */
export function conversationStatusOf(session: Session): ConversationStatus {
  return streamStatusPayload(session).status;
}

function streamStatusPayload(session: Session) {
  const log = session.project.history();
  const runningRuns = session.project.data.runs.filter(
    (run) => run.status === "running",
  );
  const current = deriveStatus(
    true,
    log,
    session.project.openQuestions().length > 0,
    runningRuns,
    session.project.working(),
  );
  return {
    status: current.status,
    activeRun: current.activeRun,
    seq: log.at(-1)?.seq ?? 0,
    ...(current.error !== undefined ? { error: current.error } : {}),
  };
}

function forwardEvent(
  send: SendSse,
  session: Session,
  event: Stamped<ProjectEvent>,
  includeStatus = true,
) {
  const id = String(event.seq);
  switch (event.type) {
    case "message":
      if (event.text.trim() !== "") {
        send(
          "message.created",
          {
            seq: event.seq,
            role: event.from === "person" ? "person" : "assistant",
            text: clippedTurnText(event.text),
            at: event.at,
          },
          id,
        );
      }
      if (includeStatus) send("status", streamStatusPayload(session));
      break;
    case "question":
      send(
        "question.opened",
        {
          seq: event.seq,
          questionId: event.question.id,
          at: event.at,
          asked: event.question.asked,
        },
        id,
      );
      if (includeStatus) send("status", streamStatusPayload(session));
      break;
    case "answer":
      send(
        "question.answered",
        {
          seq: event.seq,
          questionId: event.id,
          at: event.at,
          answer: event.answer,
        },
        id,
      );
      if (includeStatus) send("status", streamStatusPayload(session));
      break;
    case "question-withdrawn":
      send(
        "question.withdrawn",
        {
          seq: event.seq,
          questionId: event.id,
          at: event.at,
        },
        id,
      );
      if (includeStatus) send("status", streamStatusPayload(session));
      break;
    case "handled":
    case "error":
      if (includeStatus) send("status", streamStatusPayload(session), id);
      break;
    default:
      break;
  }
}

export function mountConversationRoutes(
  router: Router,
  prefix: string,
  ctx: RouteContext,
) {
  router.get(
    `${prefix}/conversation`,
    ctx.withRecord(async (record, request) => {
      const snapshot = await ctx.conversationSnapshot(record, request);
      const conversation = projectConversation(snapshot);
      if (conversation.pendingDocumentApproval !== null) {
        const summary = await pendingApprovalSummary(
          artifactReader(ctx.core(), snapshot.record.projectId),
          snapshot.data,
          conversation.pendingDocumentApproval,
        );
        if (summary !== undefined) {
          conversation.pendingDocumentApproval = {
            ...conversation.pendingDocumentApproval,
            summary,
          };
        }
      }
      return json(conversation);
    }),
  );
  router.post(
    `${prefix}/messages`,
    ctx.changes(
      ctx.withSession(async (session, request) => {
        const body = SendMessageBody(await readJsonBody(request));
        if (body instanceof type.errors)
          return refuse(400, "invalid_message", body.summary);
        const text = deliveredText(body.content);
        if (text === "")
          return refuse(400, "empty_message", "The message is empty.");
        const kept = await session.tell(text);
        if (!kept)
          return refuse(
            409,
            "session_closed",
            "The project session is closed.",
          );
        return json({ seq: kept.seq, at: kept.at }, 202);
      }),
    ),
  );
  router.get(
    `${prefix}/steps`,
    ctx.withRecord(async (record) => {
      const [log, runningAgents] = await Promise.all([
        ctx.log(record),
        ctx.runningAgents(record),
      ]);
      const results = new Map(
        log.flatMap<[string, Extract<Log[number], { type: "shell-done" }>]>(
          (event) => (event.type === "shell-done" ? [[event.id, event]] : []),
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
    `${prefix}/stream`,
    ctx.withSession(async (session, request, url) => {
      const cursor = parseLastEventId(request, url);
      return eventStream(request, (send) => {
        const history = session.project.history();
        const headSeq = history.at(-1)?.seq ?? 0;
        // Clamp stale high cursors so future live events are never permanently dropped.
        const effectiveCursor =
          cursor !== undefined ? Math.min(cursor, headSeq) : undefined;
        let lastSentSeq = effectiveCursor ?? headSeq;
        // Emit missed events before advancing status.seq so clients never skip replays.
        if (effectiveCursor !== undefined) {
          for (const event of history) {
            if (event.seq <= effectiveCursor) continue;
            lastSentSeq = event.seq;
            forwardEvent(send, session, event, false);
          }
        }
        // Send an immediate status chunk so Bun flushes SSE headers right away.
        send("status", streamStatusPayload(session));
        const unsubscribe = session.project.subscribe((heard) => {
          if ("kept" in heard) {
            if (heard.kept.seq <= lastSentSeq) return;
            lastSentSeq = heard.kept.seq;
            forwardEvent(send, session, heard.kept);
            return;
          }
          switch (heard.run.type) {
            case "records.changed":
              send("records.changed", {
                seq: session.project.history().at(-1)?.seq ?? 0,
              });
              break;
            case "plan.changed":
              send("plan.changed", {
                seq: session.project.history().at(-1)?.seq ?? 0,
              });
              break;
            case "message.delta":
              send("message.delta", heard.run.delta);
              break;
            case "message.run.started":
            case "message.run.ended":
              send("status", streamStatusPayload(session));
              break;
          }
        });
        const ping = setInterval(() => send("ping", {}), 15_000);
        return () => {
          clearInterval(ping);
          unsubscribe();
        };
      });
    }),
  );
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
        const attached = new Map<string, AttachedFile>();
        for (const file of files) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const kept = await session.project.attach(
            { title: materialName(file.name), bytes },
            (title) => safeWriteInside(inputs, title, bytes),
          );
          attached.set(kept.artifactId, kept);
        }
        const materials = [...attached.values()];
        // "false" only uploads: the answer that names the files tells the coordinator of them.
        if (form.get("deliver") !== "false") {
          await session.tell(
            [
              WORDING.materialNote(
                materials.map(({ title }) => `inputs/${title}`),
              ),
              message,
            ]
              .filter((line) => line !== "")
              .join("\n"),
            session.project.attachments(
              materials.map(({ artifactId }) => artifactId),
            ),
          );
        }
        return json({ materials });
      }),
    ),
  );
  // Main's removeMaterial: the file leaves the project and the coordinator's folder, and the
  // coordinator hears it; its saved versions stay.
  router.delete(
    `${prefix}/materials/:artifactId`,
    ctx.changes(
      ctx.withSession(async (session, _request, _url, { artifactId = "" }) => {
        const workspace = join(
          session.project.root,
          "coordinator",
          "workspace",
        );
        const material = await session.project.detach(
          artifactId,
          async (title) => {
            await safeRemoveInside(workspace, join("inputs", title));
            await safeRemoveInside(workspace, join(".inputs", "files", title));
          },
        );
        if (!material)
          return refuse(404, "material_not_found", "No such attached file.");
        await session.note(WORDING.materialRemoved(`inputs/${material.title}`));
        return json({ artifactId, title: material.title, told: true });
      }),
    ),
  );
  router.post(
    `${prefix}/answers`,
    ctx.changes(
      ctx.withSession(async (session, request) => {
        const body = AnswerQuestionBody(await readJsonBody(request));
        if (body instanceof type.errors)
          return refuse(400, "invalid_answer", body.summary);
        const answered = await session.answer(body.questionId, body.answer);
        if (!answered)
          return refuse(
            409,
            "session_stopping",
            "Stopped before the answer was saved.",
          );
        return json({ questionId: body.questionId });
      }),
    ),
  );
}
