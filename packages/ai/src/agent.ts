import { mkdir, readFile, realpath, stat } from "node:fs/promises";
import { extname, isAbsolute } from "node:path";
import { CODEX_PROVIDER, withCodexContentTypeRepair } from "@corbits/codex-provider";
import {
  createAgent,
  createDirectorRegistry,
  defaultDirectorFactory,
  defineAgent,
  defineDirector,
  defineTool,
  type AgentDefinition,
  type AuthorizeFn,
  type BaseEnv,
} from "@intx/agent";
import { createDependencies, type Dependencies, type ProviderAdapter } from "@intx/inference";
import { createDefaultDirector } from "@intx/inference/default-director";
import type { ImageBlock } from "@intx/types/runtime";
import type { AuditStore, ContextStore } from "@intx/types/runtime-core";
import { type } from "arktype";
import { loadAdapterRegistry } from "@intx/inference/providers";
import { customAdapter, nativeAdapter } from "./adapters/index.ts";
import { COMPACTOR, compacting, keepRecent } from "./compaction.ts";
import type { Model } from "./models.ts";
import { createThrashDetector, withThrashHalt, type ThrashDetector } from "./thrash.ts";
import type { ShellTarget } from "./tools.ts";

export { createThrashDetector, THRASH_HALT_AT, THRASH_WARN_AT, withThrashHalt, type ThrashDetector, type ThrashResult } from "./thrash.ts";

export type LoopHooks = {
  /** Every native inference event, as it streams. */
  live?(event: unknown): void;
  /** What the model wrote before a tool call or at the end of a turn, as one message. */
  said?(text: string): Promise<unknown>;
  shell?(id: string, command: string): Promise<unknown>;
  shellDone?(id: string, output: string, code: number): Promise<unknown>;
  error?(text: string): Promise<unknown>;
  /** What reached the agent since its turn began; it reads this in place of its next command's output. */
  heard?(): Promise<string | undefined>;
};

export type AgentLoop = {
  /**
   * Hands the agent a message; messages sent while it works are taken in order. Resolves to its
   * reply, whether it was told its minutes were up before replying, and the inference error when
   * the model call failed.
   */
  send(text: string, options?: { onTextDelta?: (delta: string) => void }): Promise<{ reply: string; outOfTime: boolean; error?: string }>;
  stop(): Promise<void>;
};

// Whether the agent has been told its minutes are up or hit an inference error during the current send.
type Told = { outOfTime: boolean; inferenceError?: string };

/** When a timed agent's time is up, as epoch milliseconds; undefined for an agent with no limit. */
export type Deadline = () => number | undefined;

// Time past the deadline to wrap up before the agent is halted.
const GRACE_MS = 2 * 60_000;

const TIME_UP = "Your minutes are up. Stop and reply with what is done and what is left.";

const pastDeadline = (deadline: Deadline, by = 0) => {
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
// Anthropic's limit for one image; OpenAI's is higher.
const IMAGE_BYTES = 5 * 1024 * 1024;
// Keep only recent tool calls' base64 images in memory so long sessions stay bounded.
const MAX_SHOWN_CALLS = 10;

async function statOrUndefined(path: string) {
  try {
    return await stat(path);
  } catch {
    return undefined;
  }
}

/** The images at the model's paths, and a note for each path that is not one it may see. */
async function readImages(target: ShellTarget, paths: readonly string[]) {
  const images: ImageBlock[] = [];
  const notes: string[] = [];
  for (const path of paths) {
    const host = target.hostPath(path, target.paths.workspace);
    const info = await statOrUndefined(host);
    const mimeType = IMAGE_MIME[extname(host).toLowerCase()];
    if (!info?.isFile()) notes.push(`${path} does not exist`);
    else {
      const real = await realpath(host);
      // A link the model made may point anywhere the host can read; the target knows what the model reaches.
      if (isAbsolute(target.modelText(real))) notes.push(`${path} is outside your workspace`);
      else if (mimeType === undefined) notes.push(`${path} is not a PNG, JPEG, GIF or WebP image`);
      else if (info.size > IMAGE_BYTES) notes.push(`${path} is over 5 MB`);
      else images.push({ type: "image", source: { kind: "base64", mimeType, data: (await readFile(real)).toString("base64") } });
    }
  }
  return { images, notes };
}

type ShellToolOptions = {
  target: ShellTarget;
  hooks: LoopHooks;
  flush: () => Promise<unknown>;
  deadline: Deadline;
  told: Told;
  thrash: ThrashDetector;
  shown: Map<string, ImageBlock[]> | undefined;
};

/**
 * `shown` collects the images each call showed, by call id, for the adapter to send with its result;
 * undefined when the model reads no images.
 */
function shellTool({ target, hooks, flush, deadline, told, thrash, shown }: ShellToolOptions) {
  const definition = {
    name: "shell",
    description:
      "Runs a shell command in your isolated workspace and returns its exit code and combined output. Use it to read, write, run and check anything there, including builder commands. stdin is closed. A command still running after timeout_seconds is stopped, so give long builds and installs a longer timeout. Images listed in show are shown to you after the output.",
    inputSchema: {
      type: "object",
      properties: {
        command: { type: "string", description: "The command, as you would type it in sh." },
        timeout_seconds: { type: "number", description: "Seconds before the command is stopped. Default 120." },
        show: { type: "array", items: { type: "string" }, description: "Paths of PNG, JPEG, GIF or WebP images in your workspace to look at, such as a screenshot the command saved." },
      },
      required: ["command"],
    },
  };
  return defineTool({
    id: "builder/shell",
    definitions: [{ name: definition.name }],
    factory: () => ({
      definitions: [definition],
      async run(call, signal) {
        const command = typeof call.arguments["command"] === "string" ? call.arguments["command"] : "";
        const raw = Number(call.arguments["timeout_seconds"]);
        const seconds = Number.isFinite(raw) && raw > 0 ? Math.min(Math.max(Math.round(raw), 1), 3600) : 120;
        await flush();
        const heard = await hooks.heard?.();
        if (heard) return { callId: call.id, content: `[Not run: this arrived first.]\n\n${heard}\n\n[Run the command again if it still fits.]`, isError: false };
        await hooks.shell?.(call.id, command);
        const result = await target.exec(command, { timeoutMs: seconds * 1000, signal });
        await hooks.shellDone?.(call.id, result.output, result.code);
        const thrashCheck = thrash.record(command, result.code);
        if (pastDeadline(deadline)) told.outOfTime = true;
        const show = Array.isArray(call.arguments["show"]) ? call.arguments["show"].map(String) : [];
        const notes = [
          result.timedOut ? `[stopped after ${String(seconds)} seconds]` : "",
          pastDeadline(deadline) ? `[${TIME_UP}]` : "",
          thrashCheck.warning ?? "",
        ];
        if (show.length > 0 && !shown) notes.push("[Not shown: this model reads no images.]");
        if (show.length > 0 && shown) {
          const { images, notes: unseen } = await readImages(target, show);
          if (images.length > 0) {
            shown.set(call.id, images);
            while (shown.size > MAX_SHOWN_CALLS) {
              const oldest = shown.keys().next().value;
              if (oldest === undefined) break;
              shown.delete(oldest);
            }
          }
          notes.push(...unseen.map((note) => `[Not shown: ${note}.]`));
        }
        const content = [`exit code ${String(result.code)}\n${result.output}`, ...notes].filter((part) => part !== "").join("\n");
        return { callId: call.id, content, isError: false };
      },
    }),
  });
}

// Interchange's own adapters, plus ChatGPT sign-in through the Codex backend.
const DEPENDENCIES = {
  ...createDependencies(
    await loadAdapterRegistry([
      { provider: CODEX_PROVIDER, specifier: import.meta.resolve("@corbits/codex-provider"), export: "createCodexResponsesAdapter" },
    ]),
  ),
  // The Codex backend leaves Content-Type off some event streams.
  fetch: withCodexContentTypeRepair(globalThis.fetch),
};

const withAdapter = (deps: Dependencies, wrap: (adapter: ProviderAdapter) => ProviderAdapter): Dependencies => ({
  ...deps,
  adapters: { has: (provider) => deps.adapters.has(provider), resolve: (source, quirks) => wrap(deps.adapters.resolve(source, quirks)) },
});

/**
 * Interchange's default director with two endings it lacks. A turn with no text and no command ends
 * the send with an empty reply: the default director would wait for another message instead, so
 * send() never resolved and every later message queued behind it. And an agent still working a
 * grace period after its time is up is halted. A halt saves the conversation and replies, so the
 * next message carries on from there. A long conversation is compacted to fit the model's window.
 */
function timedDirectors(deadline: Deadline, told: Told, model: Model, thrash: ThrashDetector) {
  const timed = defineDirector<Record<string, never>>({
    id: "builder/timed",
    configSchema: type({}),
    factory: (_config, _env, agent) => {
      const inner = compacting(
        withThrashHalt(
          createDefaultDirector(agent.systemPrompt, [...agent.toolDefinitions], {
            afterInferenceDone: (_state, turn) => {
              const said = turn.content.some((part) => part.type === "tool_call" || (part.type === "text" && part.text.trim() !== ""));
              if (!said) return { type: "halt", reason: "" };
              const thrashReason = thrash.haltReason();
              if (thrashReason !== undefined) return { type: "halt", reason: thrashReason };
              if (!pastDeadline(deadline, GRACE_MS)) return { type: "continue" };
              told.outOfTime = true;
              return { type: "halt", reason: TIME_UP };
            },
          }),
          thrash,
        ),
        model,
      );
      return {
        decide(event, state, caps) {
          if (event.type === "inference.done" || event.type === "message.received") told.inferenceError = undefined;
          else if (event.type === "inference.error") told.inferenceError = event.error.message;
          return inner.decide(event, state, caps);
        },
      };
    },
  });
  return createDirectorRegistry({ factories: [defaultDirectorFactory, timed.factory], defaultId: timed.factory.id });
}

// The loop already surfaces commands, replies and errors through LoopHooks, so
// Interchange's internal audit ledger is not persisted separately.
const DISCARD_AUDIT_STORE: AuditStore = {
  commitAudit: () => Promise.resolve(),
  commitErrors: () => Promise.resolve(),
  loadAudit: () => Promise.resolve([]),
};

// Every agent loop exposes only the sandboxed shell tool; deny anything else.
const shellOnlyAuthorize: AuthorizeFn = (resource, action) =>
  Promise.resolve({
    effect: resource === "tool:shell" && action === "invoke" ? "allow" : "deny",
    matchingGrants: [],
    resolvedBy: null,
  });

async function openLoopAgent(
  definition: AgentDefinition<BaseEnv>,
  options: {
    home: string;
    storage: ContextStore;
    model: Model;
    adapter: ((adapter: ProviderAdapter) => ProviderAdapter) | undefined;
    deadline: Deadline;
    told: Told;
    thrash: ThrashDetector;
    rules: (() => string) | undefined;
    hooks: LoopHooks;
    onDelta: (token: string) => void;
  },
) {
  const { model, adapter, deadline, told, thrash, hooks } = options;
  await mkdir(options.home, { recursive: true });
  const agent = await createAgent(definition, {
    sources: [
      {
        id: "main",
        provider: model.provider,
        baseURL: model.baseURL,
        credentialId: "model",
        model: model.model,
        ...(model.maxTokens !== undefined ? { defaults: { maxTokens: model.maxTokens } } : {}),
        ...(model.quirks ? { quirks: model.quirks } : {}),
      },
    ],
    defaultSource: "main",
    deps: adapter ? withAdapter(DEPENDENCIES, adapter) : DEPENDENCIES,
    readCurrentMaterial: () => ({ secret: typeof model.key === "function" ? model.key() : model.key }),
    storage: options.storage,
    workdir: options.home,
    audit: DISCARD_AUDIT_STORE,
    authorize: shellOnlyAuthorize,
    directors: timedDirectors(deadline, told, model, thrash),
    compactors: { [COMPACTOR]: keepRecent(model, options.rules) },
  });
  const events = agent.stream()[Symbol.asyncIterator]();
  const watching = (async () => {
    for (let next = await events.next(); !next.done; next = await events.next()) {
      const event = next.value;
      hooks.live?.(event);
      if (event.type === "inference.text.delta") options.onDelta(event.data.token);
      // An overflow is compacted and sent again; one that compaction cannot fix comes back as the reply.
      else if (event.type === "inference.error" && event.data.error.category !== "context_overflow")
        await hooks.error?.(event.data.error.message);
    }
  })();
  return {
    agent,
    async close() {
      await agent.close();
      await events.return?.();
      await watching;
    },
  };
}

export type AgentLoopOptions = {
  id: string;
  systemPrompt: string;
  target: ShellTarget;
  model: Model;
  /** The agent's own folder on the host, outside its sandbox. */
  home: string;
  /** Where the agent's conversation is persisted so a reopened project carries on. */
  storage: ContextStore;
  hooks?: LoopHooks;
  /** When its time is up; an agent without one works until it replies. */
  deadline?: Deadline;
  /** The person's rules as they stand, which a compacted conversation starts with. */
  rules?: () => string;
};

function createSerialQueue() {
  let tail: Promise<void> = Promise.resolve();
  return <T>(run: () => Promise<T>): Promise<T> => {
    const previous = tail;
    let release!: () => void;
    tail = new Promise<void>((resolve) => {
      release = resolve;
    });
    return (async () => {
      await previous;
      try {
        return await run();
      } finally {
        release();
      }
    })();
  };
}

/** One @intx/agent on the host whose only reach into the world is a shell in its target. */
export function agentLoop(options: AgentLoopOptions): AgentLoop {
  const { model, hooks = {}, deadline = () => undefined } = options;
  const told: Told = { outOfTime: false };
  const thrash = createThrashDetector();
  const shown = new Map<string, ImageBlock[]>();
  const native = nativeAdapter(model, shown);
  const adapter = native ?? customAdapter(model);
  let written = "";
  let activeTextDelta: ((delta: string) => void) | undefined;
  const flush = async () => {
    const text = written.trim();
    written = "";
    if (text !== "") await hooks.said?.(text);
    return text;
  };
  const definition = defineAgent({
    id: options.id,
    systemPrompt: options.systemPrompt,
    tools: [shellTool({ target: options.target, hooks, flush, deadline, told, thrash, shown: native ? shown : undefined })],
    capabilities: [],
    inference: { sources: [{ provider: model.provider, model: model.model }] },
  });

  const open = () =>
    openLoopAgent(definition, {
      home: options.home,
      storage: options.storage,
      model,
      adapter,
      deadline,
      told,
      thrash,
      rules: options.rules,
      hooks,
      onDelta: (token) => {
        written += token;
        if (token !== "") activeTextDelta?.(token);
      },
    });

  let opened: ReturnType<typeof open> | undefined;
  const enqueue = createSerialQueue();
  const resolveAgent = async () => {
    const opening = (opened ??= open());
    try {
      return (await opening).agent;
    } catch (error) {
      if (opened === opening) opened = undefined;
      throw error;
    }
  };

  const send = (text: string, sendOptions?: { onTextDelta?: (delta: string) => void }): Promise<{ reply: string; outOfTime: boolean; error?: string }> =>
    enqueue(async () => {
      activeTextDelta = sendOptions?.onTextDelta;
      try {
        const agent = await resolveAgent();
        told.outOfTime = false;
        told.inferenceError = undefined;
        thrash.reset();
        const result = await agent.send(text, model.effort !== undefined ? { inference: { effort: model.effort } } : undefined);
        const streamed = await flush();
        const reply = result.type === "reply" ? result.reply : "";
        // An inference failure comes back as reply text that was never streamed.
        if (streamed === "" && reply.trim() !== "") await hooks.said?.(reply);
        const error = told.inferenceError;
        return { reply: reply || streamed, outOfTime: told.outOfTime, ...(error !== undefined ? { error } : {}) };
      } finally {
        activeTextDelta = undefined;
      }
    });

  return {
    send,
    async stop() {
      written = "";
      const current = opened;
      opened = undefined;
      if (current) await (await current).close();
    },
  };
}
