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
  type OnDelta,
  type Tool,
} from "@corbits-experimental/core-adapter-kit";
import {
  createLocalRuntime,
  type LocalRuntime,
} from "@corbits-experimental/core-local";
import {
  bytes,
  failure,
  imageBlock,
  totalUsage,
  type CancelRequest,
  type ContentBlock,
  type Director,
  type Event,
  type GateAnswer,
  type GateRef,
  type Inference,
  type InferenceOptions,
  type InferenceSourceRef,
  type RunReport,
  type RunState,
  type SourceUsage,
  type TokenUsage,
  type ToolDefinition,
  type UsageView,
} from "@corbits-experimental/core-protocol";
import {
  createModelInference,
  type ModelInferenceOptions,
} from "./adapters/index.ts";
import { compactAtTokens, keepRecent } from "./compaction.ts";
import type { Model } from "./models.ts";
import { detectThrash } from "./thrash.ts";
import type { ShellTarget } from "./tools.ts";

export { detectThrash, THRASH_HALT_AT, THRASH_WARN_AT } from "./thrash.ts";
export type { LocalRuntime } from "@corbits-experimental/core-local";
export type {
  CancelRequest,
  Director,
  Event,
  GateAnswer,
  GateRef,
  Inference,
  InferenceSourceRef,
  RunReport,
  RunState,
  SourceUsage,
  TokenUsage,
  UsageView,
} from "@corbits-experimental/core-protocol";
export type {
  InferenceDelta,
  OnDelta,
  Tool,
} from "@corbits-experimental/core-adapter-kit";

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
const DEFAULT_MAX_TURNS = 100;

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
  deadline?: Deadline;
  onOutOfTime?: () => void;
  signal?: () => AbortSignal | undefined;
};

/** Creates Builder's sandboxed `shell` tool as a native Core `Tool`. */
export function createShellTool(options: ShellToolOptions): Tool {
  const {
    target,
    hooks = {},
    deadline = () => undefined,
    onOutOfTime,
  } = options;
  return defineTool({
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
          description: "Seconds before the command is stopped. Default 120.",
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
    async handler(args, use) {
      const command =
        typeof args["command"] === "string" ? args["command"] : "";
      const raw = Number(args["timeout_seconds"]);
      const seconds =
        Number.isFinite(raw) && raw > 0
          ? Math.min(Math.max(Math.round(raw), 1), 3600)
          : 120;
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
  model: Model;
  source?: InferenceSourceRef | ((ctx: AgentContext) => InferenceSourceRef);
  inferenceOptions?:
    | Omit<InferenceOptions, "systemPrompt">
    | ((ctx: AgentContext) => Omit<InferenceOptions, "systemPrompt">);
  tools?: readonly ToolDefinition[];
  compactor?: Compactor;
  rules?: () => string;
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
  const threshold = compactAtTokens(model);
  const compactor = options.compactor ?? keepRecent(model, options.rules);
  const defaultInference: Omit<InferenceOptions, "systemPrompt"> = {
    ...(model.maxTokens !== undefined ? { maxTokens: model.maxTokens } : {}),
    ...(model.effort !== undefined ? { effort: model.effort } : {}),
  };

  return defineAgent({
    id: normalizeDirectorId(options.id),
    systemPrompt: options.systemPrompt,
    source:
      options.source ?? (() => ({ sourceId: "default", model: model.model })),
    inference: options.inferenceOptions ?? defaultInference,
    conversation: "open",
    ...(options.tools !== undefined ? { tools: options.tools } : {}),
    ...(threshold !== undefined ? { compactAtTokens: threshold } : {}),
    compactor,
    maxTurns: options.maxTurns ?? DEFAULT_MAX_TURNS,
    before(ctx) {
      if (pastDeadline(deadline, GRACE_MS)) {
        onOutOfTime?.();
        return {
          fail: failure({
            code: "deadline-exceeded",
            message: TIME_UP,
            retryable: false,
          }),
        };
      }
      const thrash = detectThrash(ctx.state);
      if (thrash !== undefined) return thrash;
      return options.before?.(ctx);
    },
    ...(options.after ? { after: options.after } : {}),
  });
}

export type BuilderSendResult = {
  reply: string;
  outOfTime: boolean;
  error?: string;
  report: RunReport;
};

export type BuilderUsage = {
  total: TokenUsage;
  bySource: readonly SourceUsage[];
  view: UsageView;
};

export type BuilderAgentOptions = {
  id: string;
  /** Existing Core runId to resume on a shared LocalRuntime. */
  runId?: string;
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
  /** Initial live delta subscriber. */
  onDelta?: OnDelta;
  hooks?: LoopHooks;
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
  /** Subscribes to live inference deltas and returns an unsubscribe function. */
  onDelta(listener: OnDelta): () => void;
  /** Sends a user message, driving the run until it rests on a reply, opens a gate, or ends. */
  send(
    text: string,
    options?: { onTextDelta?: (delta: string) => void },
  ): Promise<BuilderSendResult>;
  /** Answers an open gate on the active run and drives it forward. */
  answer(gate: GateRef | undefined, answer: GateAnswer): Promise<RunReport>;
  /** Cancels the active run. */
  cancel(request?: CancelRequest): Promise<void>;
  /** Returns the current folded `RunState` of the active run. */
  state(): Promise<RunState>;
  /** Returns the event log of the active run. */
  events(read?: { readonly stored?: boolean }): Promise<readonly Event[]>;
  /** Returns aggregated and per-source token usage of the active run. */
  usage(): Promise<BuilderUsage>;
  /** Closes this agent handle (disposing the runtime only when owned by this agent). */
  close(): Promise<void>;
};

function isMissingRunError(cause: unknown): boolean {
  if (typeof cause !== "object" || cause === null) return false;
  const code = "code" in cause ? cause.code : undefined;
  return (
    code === "no-such-run" ||
    code === "run-not-found" ||
    code === "run-deleted" ||
    code === "director-not-found"
  );
}

function isRecoverableResumeError(cause: unknown): boolean {
  if (isMissingRunError(cause)) return true;
  if (typeof cause !== "object" || cause === null) return false;
  const code = "code" in cause ? cause.code : undefined;
  return (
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

function createSerialQueue() {
  let tail: Promise<void> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const previous = tail;
    const { promise, resolve } = Promise.withResolvers<void>();
    tail = promise;
    return (async () => {
      await previous;
      try {
        return await run();
      } finally {
        resolve();
      }
    })();
  };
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

  const deltaListeners = new Set<OnDelta>();
  if (options.onDelta) deltaListeners.add(options.onDelta);
  const dispatchDelta: OnDelta = (delta, context) => {
    for (const listener of deltaListeners) listener(delta, context);
  };

  const tools: Tool[] = [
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

  const director = defineBuilderDirector({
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
          createModelInference(model, {
            ...(options.fetch ? { fetch: options.fetch } : {}),
            onDelta: dispatchDelta,
          }),
        tools: createToolsFromHandlers({ tools }),
      },
    });

  const enqueue = createSerialQueue();

  const requireRunId = (): string => {
    if (closed) throw new AgentClosedError();
    if (activeRunId === undefined)
      throw new Error("Agent run has not started yet.");
    return activeRunId;
  };

  return {
    get runId() {
      return activeRunId;
    },
    director,
    onDelta(listener: OnDelta) {
      deltaListeners.add(listener);
      return () => {
        deltaListeners.delete(listener);
      };
    },
    send(
      text: string,
      sendOptions?: { onTextDelta?: (delta: string) => void },
    ): Promise<BuilderSendResult> {
      return enqueue(async () => {
        if (closed) throw new AgentClosedError();
        outOfTime = false;
        cancelledThisTurn = false;
        pendingCancel = undefined;
        let streamed = "";
        const listener: OnDelta = (delta) => {
          if (delta.type === "text" && delta.text !== "") {
            streamed += delta.text;
            sendOptions?.onTextDelta?.(delta.text);
          }
        };
        deltaListeners.add(listener);
        try {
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
              ...(options.labels !== undefined
                ? { labels: options.labels }
                : {}),
            });
            activeRunId = runId;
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
                await runtime.send(activeRunId, text);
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
          const hasNewAssistantText = newEntries.some(
            (entry) =>
              entry.turn.role === "assistant" &&
              entry.turn.content.some(
                (block) => block.type === "text" && block.text.trim() !== "",
              ),
          );
          const reply =
            report.status !== "cancelled" &&
            report.status !== "failed" &&
            hasNewAssistantText
              ? (report.reply ?? streamed)
              : "";
          if (reply.trim() !== "") await hooks.said?.(reply);
          if (report.error) await hooks.error?.(report.error.message);
          return {
            reply,
            outOfTime,
            ...(report.error ? { error: report.error.message } : {}),
            report,
          };
        } finally {
          deltaListeners.delete(listener);
        }
      });
    },
    async answer(
      gate: GateRef | undefined,
      answer: GateAnswer,
    ): Promise<RunReport> {
      const runId = requireRunId();
      await runtime.answer(gate, answer);
      return runtime.run(runId);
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
    async state(): Promise<RunState> {
      return runtime.state(requireRunId());
    },
    async events(read?: {
      readonly stored?: boolean;
    }): Promise<readonly Event[]> {
      return runtime.events(requireRunId(), read);
    },
    async usage(): Promise<BuilderUsage> {
      const current = await runtime.state(requireRunId());
      return {
        total: totalUsage(current),
        bySource: current.usage.bySource,
        view: current.usage,
      };
    },
    async close(): Promise<void> {
      if (closed) return;
      closed = true;
      deltaListeners.clear();
      if (ownsRuntime) {
        await runtime[Symbol.asyncDispose]();
      }
    },
  };
}
