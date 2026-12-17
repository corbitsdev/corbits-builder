import { readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute } from "node:path";
import {
  defineAgent,
  type After,
  type AgentContext,
  type Before,
  type Compactor,
  type SeamContext,
} from "@corbits-experimental/core";
import {
  createToolsFromHandlers,
  defineTool,
  type Tool,
} from "@corbits-experimental/core-adapter-kit";
import {
  createLocalRuntime,
  type LocalRuntime,
} from "@corbits-experimental/core-local";
import {
  bytes,
  imageBlock,
  textOf,
  type CancelRequest,
  type ContentBlock,
  type Director,
  type Inference,
  type InferenceOptions,
  type InferenceSourceRef,
  type PortContext,
  type RunReport,
  type RunState,
  type ToolDefinition,
} from "@corbits-experimental/core-protocol";
import {
  createModelInference,
  joinSignedText,
  type ModelInferenceOptions,
} from "./adapters/index.ts";
import { compactAtTokens, keepRecent } from "./compaction.ts";
import type { Model } from "./models.ts";
import { detectThrash } from "./thrash.ts";
import type { ShellTarget } from "./tools.ts";

export { detectThrash, THRASH_HALT_AT, THRASH_WARN_AT } from "./thrash.ts";
export type { Tool } from "@corbits-experimental/core-adapter-kit";
export type { LocalRuntime } from "@corbits-experimental/core-local";
export type {
  Inference,
  RunReport,
  RunState,
  TokenUsage,
} from "@corbits-experimental/core-protocol";

export class AgentClosedError extends Error {
  constructor(message = "Agent is closed") {
    super(message);
    this.name = "AgentClosedError";
  }
}

export type LoopHooks = {
  /** What the model wrote before a tool call or at the end of a turn, as one message. */
  said?(text: string): Promise<unknown>;
  shell?(id: string, command: string): Promise<unknown>;
  shellDone?(id: string, output: string, code: number): Promise<unknown>;
  error?(text: string): Promise<unknown>;
  /** What reached the agent since its turn began; it reads this in place of its next command's output. */
  heard?(): Promise<string | undefined>;
};

/** When a timed agent's time is up, as epoch milliseconds; undefined for an agent with no limit. */
export type Deadline = () => number | undefined;

// Time past the deadline to wrap up before the agent is halted.
const GRACE_MS = 2 * 60_000;
const TIME_UP =
  "Your minutes are up. Stop and reply with what is done and what is left.";
export const DEFAULT_MAX_TURNS = 500;

const pastDeadline = (deadline: Deadline, by = 0): boolean => {
  const at = deadline();
  return at !== undefined && Date.now() > at + by;
};

const IMAGE_MIME: Readonly<Record<string, string>> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
};
// Anthropic's limit for one image; other providers are higher.
const IMAGE_BYTES = 5 * 1024 * 1024;

type ImageContentBlock = Extract<ContentBlock, { type: "image" }>;

async function statOrUndefined(path: string) {
  try {
    return await stat(path);
  } catch {
    return undefined;
  }
}

/** Reads workspace images as Core blob-backed ImageBlocks, returning notes for any unreadable path. */
async function readImages(target: ShellTarget, paths: readonly string[]) {
  const images: ImageContentBlock[] = [];
  const notes: string[] = [];
  for (const path of paths) {
    const host = target.hostPath(path, target.paths.workspace);
    const info = await statOrUndefined(host);
    const mimeType = IMAGE_MIME[extname(host).toLowerCase()];
    if (!info?.isFile()) {
      notes.push(`${path} does not exist`);
      continue;
    }
    const real = await realpath(host);
    if (isAbsolute(target.modelText(real))) {
      notes.push(`${path} is outside your workspace`);
    } else if (mimeType === undefined) {
      notes.push(`${path} is not a PNG, JPEG, GIF or WebP image`);
    } else if (info.size > IMAGE_BYTES) {
      notes.push(`${path} is over 5 MB`);
    } else {
      const data = await readFile(real);
      images.push(imageBlock(bytes(new Uint8Array(data), mimeType)));
    }
  }
  return { images, notes };
}

/** Normalizes any Builder agent identifier into a valid Core director name (`[a-z0-9-]+(/[a-z0-9-]+)*`). */
export function normalizeDirectorId(raw: string): string {
  const segments = raw
    .toLowerCase()
    .split("/")
    .map((segment) =>
      segment.replace(/[^a-z0-9-]+/gu, "-").replace(/^-+|-+$/gu, ""),
    )
    .filter((segment) => segment !== "");
  const normalized = segments.join("/") || "builder";
  return normalized.slice(0, 100);
}

export type ShellToolOptions = {
  target: ShellTarget;
  hooks?: LoopHooks;
  /** Optional external out-of-time flag when reusing a pre-constructed director and shell tool. */
  isOutOfTime?: () => boolean;
  deadline?: Deadline;
  onOutOfTime?: () => void;
  signal?: () => AbortSignal | undefined;
};

const SHELL_TOOL_DEFINITION = {
  name: "shell",
  description:
    "Runs a shell command in your isolated workspace and returns its exit code and combined output. Use it to read, write, run and check anything there, including builder commands. stdin is closed. A command still running after timeout_seconds is stopped, so give long builds and installs a longer timeout. Images listed in show are shown to you after the output.",
  inputSchema: {
    type: "object",
    properties: {
      command: {
        type: "string",
        description: "The command, as you would type it in sh.",
      },
      timeout_seconds: {
        type: "number",
        description: "Seconds before the command is stopped. Default 30.",
      },
      show: {
        type: "array",
        items: { type: "string" },
        description:
          "Paths of PNG, JPEG, GIF or WebP images in your workspace to look at, such as a screenshot the command saved.",
      },
    },
    required: ["command"],
  },
} as const;
// A reply that reaches the output limit ends inside its last call, whose arguments then hold no command.
const NO_COMMAND =
  "Not run: this call had no readable command, because its arguments were cut off or malformed. Send it again. If it was long, split it into smaller calls, such as writing a large file in parts.";

/** Creates a shared `shell` tool that delegates each call to the run's project-scoped `shell` tool. */
export function createRoutedShellTool(
  resolve: (context: PortContext) => Tool | undefined,
): Tool {
  return defineTool({
    ...SHELL_TOOL_DEFINITION,
    async handler(args, use) {
      const delegated = resolve(use.context);
      if (!delegated) {
        return {
          content: "Project session is closed.",
          isError: true,
        };
      }
      return delegated.handler(args, use);
    },
  });
}

/** Creates Builder's sandboxed `shell` tool as a native Core `Tool`. */
export function createShellTool(options: ShellToolOptions): Tool {
  const {
    target,
    hooks = {},
    deadline = () => undefined,
    onOutOfTime,
  } = options;
  return defineTool({
    ...SHELL_TOOL_DEFINITION,
    async handler(args, use) {
      const command = args["command"];
      if (typeof command !== "string")
        return { content: NO_COMMAND, isError: true };
      const raw = Number(args["timeout_seconds"]);
      const seconds =
        Number.isFinite(raw) && raw > 0
          ? Math.min(Math.max(Math.round(raw), 1), 3600)
          : 30;
      const heard = await hooks.heard?.();
      if (heard) {
        return `[Not run: this arrived first.]\n\n${heard}\n\n[Run the command again if it still fits.]`;
      }
      await hooks.shell?.(use.call.id, command);
      const extraSignal = options.signal?.();
      const execSignal = extraSignal
        ? AbortSignal.any([use.signal, extraSignal])
        : use.signal;
      const result = await target.exec(command, {
        timeoutMs: seconds * 1000,
        signal: execSignal,
      });
      await hooks.shellDone?.(use.call.id, result.output, result.code);
      if (pastDeadline(deadline)) onOutOfTime?.();

      const show = Array.isArray(args["show"]) ? args["show"].map(String) : [];
      const notes = [
        result.timedOut ? `[stopped after ${String(seconds)} seconds]` : "",
        pastDeadline(deadline) ? `[${TIME_UP}]` : "",
      ];

      let images: ImageContentBlock[] = [];
      if (show.length > 0) {
        const loaded = await readImages(target, show);
        images = loaded.images;
        notes.push(...loaded.notes.map((note) => `[Not shown: ${note}.]`));
      }

      const content = [
        `exit code ${String(result.code)}\n${result.output}`,
        ...notes,
      ]
        .filter((part) => part !== "")
        .join("\n");
      if (images.length > 0) {
        return [{ type: "text", text: content }, ...images];
      }
      return content;
    },
  });
}

export type BuilderDirectorOptions = {
  id: string;
  systemPrompt: string | ((ctx: AgentContext) => string);
  model: Model | (() => Model);
  source?: InferenceSourceRef | ((ctx: AgentContext) => InferenceSourceRef);
  inferenceOptions?:
    | Omit<InferenceOptions, "systemPrompt">
    | ((ctx: AgentContext) => Omit<InferenceOptions, "systemPrompt">);
  tools?: readonly ToolDefinition[];
  compactor?: Compactor;
  rules?: () => string;
  /** Optional external out-of-time flag when reusing a pre-constructed director and shell tool. */
  isOutOfTime?: () => boolean;
  deadline?: Deadline;
  onOutOfTime?: () => void;
  maxTurns?: number;
  before?: (ctx: SeamContext) => Before | undefined;
  after?: (ctx: SeamContext) => After | undefined;
};

/**
 * Defines a Builder agent as a Core `Director` via `defineAgent` with `conversation: "open"`,
 * deterministic compaction (`keepRecent`), and pure thrash detection in `before`.
 */
export function defineBuilderDirector(
  options: BuilderDirectorOptions,
): Director {
  const { model, deadline = () => undefined, onOutOfTime } = options;
  const isDynamicModel = typeof model === "function";
  const resolveModel = isDynamicModel ? model : () => model;
  const threshold = isDynamicModel ? undefined : compactAtTokens(model);
  const compactor =
    options.compactor ?? keepRecent(resolveModel, options.rules);
  const defaultInference = (): Omit<InferenceOptions, "systemPrompt"> => {
    const current = resolveModel();
    return {
      ...(current.maxTokens !== undefined
        ? { maxTokens: current.maxTokens }
        : {}),
      ...(current.effort !== undefined ? { effort: current.effort } : {}),
    };
  };

  return defineAgent({
    id: normalizeDirectorId(options.id),
    systemPrompt: options.systemPrompt,
    source:
      options.source ??
      (() => ({ sourceId: "default", model: resolveModel().model })),
    inference: options.inferenceOptions ?? defaultInference,
    conversation: "open",
    ...(options.tools !== undefined ? { tools: options.tools } : {}),
    ...(threshold !== undefined ? { compactAtTokens: threshold } : {}),
    compactor,
    maxTurns: options.maxTurns ?? DEFAULT_MAX_TURNS,
    before(ctx) {
      if (ctx.answer !== undefined) {
        const { content } = ctx.answer;
        if (
          (typeof content === "string" && content !== "") ||
          (Array.isArray(content) && content.length > 0)
        ) {
          return { show: content };
        }
        return undefined;
      }
      if (pastDeadline(deadline, GRACE_MS)) {
        onOutOfTime?.();
        return {
          ask: {
            reason: "minutes_expired",
            message: TIME_UP,
          },
        };
      }
      const thrash = detectThrash(ctx.state);
      if (thrash !== undefined) return thrash;
      const custom = options.before?.(ctx);
      if (custom !== undefined) return custom;
      if (isDynamicModel) {
        const liveThreshold = compactAtTokens(resolveModel());
        const last = ctx.state.usage.last;
        if (
          liveThreshold !== undefined &&
          last !== undefined &&
          last.usage.input + last.usage.output >= liveThreshold &&
          ctx.state.conversation.some(
            (entry) => entry.turn.role === "assistant",
          )
        ) {
          return { compact: "context-budget" };
        }
      }
      return undefined;
    },
    ...(options.after ? { after: options.after } : {}),
  });
}

export type BuilderSendResult = {
  reply: string;
  outOfTime: boolean;
  paused?: boolean;
  error?: string;
  report: RunReport;
};

export type BuilderAgentOptions = {
  id: string;
  /** Pre-constructed Core director to reuse instead of building a second one. */
  director?: Director;
  /** Existing Core runId to resume on a shared LocalRuntime. */
  runId?: string;
  /** Called immediately after a fresh Core run is started, before driving inference. */
  onRunStarted?: (runId: string) => void | Promise<void>;
  /** Authenticated actor id passed to Core `runtime.run(..., { principal })`. */
  principal?: string;
  /** Labels (such as `{ tenantId, projectId }`) attached to the Core run. */
  labels?: Record<string, string>;
  systemPrompt: string | ((ctx: AgentContext) => string);
  model: Model;
  source?: InferenceSourceRef | ((ctx: AgentContext) => InferenceSourceRef);
  inferenceOptions?:
    | Omit<InferenceOptions, "systemPrompt">
    | ((ctx: AgentContext) => Omit<InferenceOptions, "systemPrompt">);
  /** Optional sandboxed shell target; when provided, adds the built-in `shell` tool. */
  target?: ShellTarget;
  /** Optional turn-scoped AbortSignal provider combined with Core's per-call tool signal. */
  signal?: () => AbortSignal | undefined;
  /** Additional or standalone Core `Tool`s. */
  tools?: readonly Tool[];
  /**
   * Optional shared `LocalRuntime` (for example, the server's SQLite-backed runtime with
   * Secrets, Isolation, and Access ports). When omitted, a private in-process runtime is created.
   */
  runtime?: LocalRuntime;
  /** Optional custom `Inference` port used when `runtime` is omitted (e.g. scripted tests). */
  inference?: Inference;
  /** Optional fetch override for the default model inference adapter. */
  fetch?: ModelInferenceOptions["fetch"];
  hooks?: LoopHooks;
  /** Optional external out-of-time flag when reusing a pre-constructed director and shell tool. */
  isOutOfTime?: () => boolean;
  deadline?: Deadline;
  rules?: () => string;
  compactor?: Compactor;
  maxTurns?: number;
  before?: (ctx: SeamContext) => Before | undefined;
  after?: (ctx: SeamContext) => After | undefined;
};

export type BuilderAgent = {
  readonly runId: string | undefined;
  readonly director: Director;
  /** Sends a user message, driving the run until it rests on a reply, opens a gate, or ends. */
  send(text: string): Promise<BuilderSendResult>;
  /** Cancels the active run. */
  cancel(request?: CancelRequest): Promise<void>;
  /** Closes this agent handle (disposing the runtime only when owned by this agent). */
  close(): Promise<void>;
};

function errorCodeOf(cause: unknown): string | undefined {
  if (typeof cause !== "object" || cause === null) return undefined;
  if (
    "failure" in cause &&
    typeof cause.failure === "object" &&
    cause.failure !== null &&
    "code" in cause.failure &&
    typeof cause.failure.code === "string"
  ) {
    return cause.failure.code;
  }
  return "code" in cause && typeof cause.code === "string"
    ? cause.code
    : undefined;
}

function isMissingRunError(cause: unknown): boolean {
  const code = errorCodeOf(cause);
  return (
    code === "no-such-run" ||
    code === "run-not-found" ||
    code === "run-deleted" ||
    code === "director-not-found"
  );
}

function isRecoverableResumeError(cause: unknown): boolean {
  if (isMissingRunError(cause)) return true;
  const code = errorCodeOf(cause);
  return (
    code === "not-found" ||
    code === "unresolved" ||
    code === "ended-records-only" ||
    code === "run-ended" ||
    code === "input.refused"
  );
}

function isRecoverableResumeReport(report: RunReport): boolean {
  if (report.status === "cancelled") return true;
  if (report.status !== "failed") return false;
  const code = report.error?.code;
  return (
    code === "director-not-found" ||
    code === "run-not-found" ||
    code === "no-such-run" ||
    code === "run-ended" ||
    code === "input.refused"
  );
}

/**
 * Creates a live Builder agent backed by Core's `defineAgent` and `LocalRuntime`.
 * Accepts either a shared `LocalRuntime` or spins up an owned in-process `LocalRuntime`.
 */
export function createBuilderAgent(options: BuilderAgentOptions): BuilderAgent {
  const { model, hooks = {}, deadline = () => undefined } = options;
  let closed = false;
  let outOfTime = false;
  let cancelledThisTurn = false;
  let pendingCancel: CancelRequest | undefined;
  let activeRunId = options.runId;

  const tools: Tool[] = options.director
    ? []
    : [
        ...(options.target
          ? [
              createShellTool({
                target: options.target,
                hooks,
                deadline,
                ...(options.signal ? { signal: options.signal } : {}),
                onOutOfTime: () => {
                  outOfTime = true;
                },
              }),
            ]
          : []),
        ...(options.tools ?? []),
      ];

  const director =
    options.director ??
    defineBuilderDirector({
      id: options.id,
      systemPrompt: options.systemPrompt,
      model,
      ...(options.source ? { source: options.source } : {}),
      ...(options.inferenceOptions
        ? { inferenceOptions: options.inferenceOptions }
        : {}),
      tools,
      ...(options.compactor ? { compactor: options.compactor } : {}),
      ...(options.rules ? { rules: options.rules } : {}),
      deadline,
      onOutOfTime: () => {
        outOfTime = true;
      },
      ...(options.maxTurns !== undefined ? { maxTurns: options.maxTurns } : {}),
      ...(options.before ? { before: options.before } : {}),
      ...(options.after ? { after: options.after } : {}),
    });

  const ownsRuntime = options.runtime === undefined;
  const runtime: LocalRuntime =
    options.runtime ??
    createLocalRuntime({
      directors: [director],
      ports: {
        inference:
          options.inference ??
          createModelInference(
            model,
            options.fetch ? { fetch: options.fetch } : {},
          ),
        tools: createToolsFromHandlers({ tools }),
      },
    });

  return {
    get runId() {
      return activeRunId;
    },
    director,
    async send(text: string): Promise<BuilderSendResult> {
      if (closed) throw new AgentClosedError();
      outOfTime = false;
      cancelledThisTurn = false;
      pendingCancel = undefined;
      let priorConversationLength = 0;
      let priorLastSeq = 0;
      const startFresh = async (): Promise<RunReport> => {
        priorConversationLength = 0;
        priorLastSeq = 0;
        // Start the Core run first so activeRunId is persisted before driving inference,
        // allowing Turn 1 cancellation to cancel Core cleanly.
        const runId = await runtime.start(director, {
          input: text,
          ...(options.principal !== undefined
            ? { principal: options.principal }
            : {}),
          ...(options.labels !== undefined ? { labels: options.labels } : {}),
        });
        activeRunId = runId;
        if (closed) throw new AgentClosedError();
        await options.onRunStarted?.(runId);
        if (closed) throw new AgentClosedError();
        if (pendingCancel !== undefined) {
          const request = pendingCancel;
          pendingCancel = undefined;
          await runtime.cancel(runId, request);
        }
        return runtime.run(runId);
      };

      let report: RunReport;
      if (activeRunId === undefined) {
        report = await startFresh();
      } else {
        let existing: RunState | undefined;
        try {
          existing = await runtime.state(activeRunId);
        } catch (cause) {
          if (!isMissingRunError(cause)) throw cause;
          existing = undefined;
        }
        if (!existing || existing.status.status !== "running") {
          activeRunId = undefined;
          report = await startFresh();
        } else {
          priorConversationLength = existing.conversation.length;
          priorLastSeq = existing.conversation.at(-1)?.seq ?? 0;
          try {
            const pauseGate = existing.gates.find(
              (gate) =>
                gate.type === "answer" && gate.gateId.startsWith("before-"),
            );
            if (pauseGate) {
              await runtime.answer(
                { runId: activeRunId, gateId: pauseGate.gateId },
                { content: text },
              );
            } else {
              await runtime.send(activeRunId, text);
            }
            if (closed) throw new AgentClosedError();
            report = await runtime.run(activeRunId);
            if (!cancelledThisTurn && isRecoverableResumeReport(report)) {
              activeRunId = undefined;
              report = await startFresh();
            }
          } catch (cause) {
            if (!isRecoverableResumeError(cause)) throw cause;
            activeRunId = undefined;
            report = await startFresh();
          }
        }
      }
      const conversation = report.state?.conversation ?? [];
      const newEntries =
        conversation.length >= priorConversationLength
          ? conversation.slice(priorConversationLength)
          : conversation.filter((entry) => entry.seq > priorLastSeq);
      const lastReply = newEntries.findLast(
        (entry) => entry.turn.role === "assistant",
      );
      let reply = "";
      if (
        report.status !== "cancelled" &&
        report.status !== "failed" &&
        lastReply !== undefined
      ) {
        reply = textOf(joinSignedText(lastReply.turn.content));
      }
      const pauseGates = report.gates.filter(
        (gate) =>
          gate.runId === report.runId &&
          gate.type === "answer" &&
          gate.gateId.startsWith("before-"),
      );
      const paused = pauseGates.length > 0;
      const minutesExpired = pauseGates.some(
        (gate) =>
          typeof gate.request === "object" &&
          gate.request !== null &&
          "reason" in gate.request &&
          gate.request.reason === "minutes_expired",
      );
      if (reply.trim() !== "") await hooks.said?.(reply);
      if (report.error) await hooks.error?.(report.error.message);
      return {
        reply,
        outOfTime:
          outOfTime || (options.isOutOfTime?.() ?? false) || minutesExpired,
        paused,
        ...(report.error ? { error: report.error.message } : {}),
        report,
      };
    },
    async cancel(
      request: CancelRequest = { reason: "cancelled" },
    ): Promise<void> {
      if (closed) return;
      cancelledThisTurn = true;
      if (activeRunId === undefined) {
        pendingCancel = request;
        return;
      }
      await runtime.cancel(activeRunId, request);
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      if (ownsRuntime) {
        await runtime[Symbol.asyncDispose]();
      }
    },
  };
}
