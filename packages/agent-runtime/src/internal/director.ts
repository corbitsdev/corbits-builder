// A Builder agent description as a Core director: the agent, its seams and modules, the layers
// its role needs, and the tools the worker's tools port runs for it.
import { defineAgent } from "@corbits-experimental/core";
import type { Tool } from "@corbits-experimental/core-adapter-kit";
import type {
  Director,
  Failure,
  PortResult,
} from "@corbits-experimental/core-protocol";
import type {
  AgentAdapters,
  AgentDirector,
  AgentDirectorSpec,
} from "../types.ts";
import { configOf } from "./config.ts";
import { trimTurns } from "./history.ts";
import { delegating, failureReply } from "./layers.ts";
import { binding, delegation, supervision } from "./modules.ts";
import { after, before, inference, show, systemPrompt } from "./seams.ts";
import { coreTool, runRefOf } from "./tools.ts";

type Built = { readonly core: Director; readonly tools: readonly Tool[] };

// What only seam packages read of an AgentDirector, kept off the object so it stays opaque.
const built = new WeakMap<AgentDirector, Built>();

export function agentDirector(spec: AgentDirectorSpec): AgentDirector {
  const tools = spec.tools.map((tool) => coreTool(tool, spec.contextOf));
  const agent = defineAgent({
    id: spec.ref,
    systemPrompt,
    // An open conversation lives across deploys, and Core keeps the tools it listed at a run's
    // start for the run's life: declared, they are in the hash, so a release that changes them
    // takes the run over with the new ones. A single run is short, and its tools are listed at its
    // start by the worker's tools port, beside its MCP servers' tools.
    ...(spec.conversation === "open"
      ? {
          tools: tools.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
        }
      : {}),
    source: { sourceId: spec.source },
    inference,
    maxTurns: spec.toolRoundLimit,
    conversation: spec.conversation,
    // Provider retries are the inference port's; Core retries only a call a dead worker left.
    retry: { attempts: 2, backoffMs: 0 },
    compactor: {
      name: "trim-history",
      keep: spec.compaction.keepTurns,
      summarize: (turns) => trimTurns(turns, spec.compaction),
    },
    modules: spec.delegates
      ? [supervision, binding, delegation]
      : [supervision, binding],
    config: configOf(spec),
    before,
    ...(spec.finish === undefined ? {} : { after }),
    ...(spec.delegates ? { show } : {}),
  });
  let core = agent;
  if (spec.onFailure === "reply")
    core = failureReply(core, spec.wording.failures);
  if (spec.delegates) core = delegating(core);
  const director: AgentDirector = { ref: core.ref, hash: core.hash };
  built.set(director, { core, tools });
  return director;
}

function internals(director: AgentDirector): Built {
  const found = built.get(director);
  if (found === undefined) {
    throw new Error(
      `director ${director.ref} was not made by agentDirector; build it with agentDirector(spec)`,
    );
  }
  return found;
}

/** Seam-internal, for worker-host only: the Core director an AgentDirector stands for. */
export const coreDirector = (director: AgentDirector): Director =>
  internals(director).core;

/** Seam-internal, for worker-host only: the Core tools the worker's tools port runs for it. */
export const coreTools = (director: AgentDirector): readonly Tool[] =>
  internals(director).tools;

// A thrown adapter error is logged whole and answered with a fixed failure: its message may name
// settings, rows or the database, which the run's log, the model and the person must not read.
// Core retries no module op, and the seams end the run on a failure, so the adapter is asked a
// second time first: a transient error (a database blip) must not end a run that finished its work.
const ASKS = 2;

async function answered<T>(
  work: () => Promise<T>,
  failure: Omit<Failure, "retryable">,
  runId: string,
  onError: (error: unknown, runId?: string) => void,
): Promise<PortResult<T>> {
  for (let ask = 1; ; ask += 1) {
    try {
      return { ok: true, output: await work() };
    } catch (cause) {
      onError(cause, runId);
      if (ask >= ASKS)
        return { ok: false, error: { ...failure, retryable: false } };
    }
  }
}

/** Seam-internal, for worker-host only: the module adapters Core's worker is given. */
export function moduleAdapters(
  adapters: AgentAdapters,
  onError: (error: unknown, runId?: string) => void,
): Readonly<Record<string, unknown>> {
  return {
    [supervision.name]: supervision.adapter({
      finishChecks: (input, context, signal) =>
        answered(
          () => adapters.finishChecks(runRefOf(context), input, signal),
          {
            code: "checks-unavailable",
            message: "the checks a finished reply waits on could not be run",
          },
          context.runId,
          onError,
        ),
    }),
    [binding.name]: binding.adapter({
      resolve: ({ source }, context, signal) =>
        answered(
          () => adapters.boundModel(runRefOf(context), source, signal),
          {
            code: "model-unavailable",
            message: `no model could be bound for source ${source}`,
          },
          context.runId,
          onError,
        ),
    }),
  };
}

const SEGMENT_OUTSIDE = /[^a-z0-9]+/g;
const MAX_REF = 100;

function segment(value: string, what: string): string {
  const made = value
    .toLowerCase()
    .replaceAll(SEGMENT_OUTSIDE, "-")
    .replaceAll(/^-+|-+$/g, "");
  if (made === "") {
    throw new Error(
      `${what} ${JSON.stringify(value)} has no letter or digit to name a director by`,
    );
  }
  return made;
}

export function directorRef(kind: "coordinator"): string;
export function directorRef(
  kind: "specialist",
  plugin: string,
  agent: string,
): string;
export function directorRef(
  kind: "coordinator" | "specialist",
  plugin?: string,
  agent?: string,
): string {
  if (kind === "coordinator") return "coordinator";
  const ref = `specialist/${segment(plugin ?? "", "plugin")}/${segment(agent ?? "", "agent")}`;
  if (ref.length > MAX_REF) {
    throw new Error(
      `director ref ${ref} is longer than ${String(MAX_REF)} characters`,
    );
  }
  return ref;
}
