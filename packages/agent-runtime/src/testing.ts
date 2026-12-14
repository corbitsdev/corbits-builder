// Runs one director in process against a scripted model, so a director's behaviour is tested by
// its conversation and outcome rather than by its commands.
import {
  createInferenceScripted,
  type InferenceScriptedOptions,
} from "@corbits-experimental/core-adapter-inference-scripted";
import { createToolsFromHandlers } from "@corbits-experimental/core-adapter-kit";
import { createLocalRuntime } from "@corbits-experimental/core-local";
import type {
  Event,
  Failure,
  Inference,
  RunStatus,
  Turn,
} from "@corbits-experimental/core-protocol";
import {
  coreDirector,
  coreTools,
  moduleAdapters,
  type AgentAdapters,
  type AgentDirector,
} from "./index.ts";

export type ScriptedRunOptions = {
  /** The run's first message; a fixed placeholder when absent. */
  readonly content?: string;
  /** Earlier turns the run opens on, as a resumed run does. */
  readonly conversation?: readonly Turn[];
  readonly labels?: Readonly<Record<string, string>>;
  /** Fakes for the modules the director carries. */
  readonly adapters?: AgentAdapters;
  /** The model each reply is served by, as a provider port reports it; none when absent. */
  readonly served?: () => string;
  /** Where a module adapter's thrown error goes; dropped when absent. */
  readonly onError?: (error: unknown, runId?: string) => void;
};

export type ScriptedRun = {
  readonly status: RunStatus;
  readonly output: unknown;
  readonly failure: Failure | undefined;
  readonly conversation: readonly Turn[];
  readonly events: readonly Event[];
};

// A run whose director asks nothing of its modules: no finish check holds, and a model bound
// with room enough that no compaction is due.
const QUIET: AgentAdapters = {
  finishChecks: () => Promise.resolve({ accessRefused: false, holds: [] }),
  boundModel: () =>
    Promise.resolve({
      kind: "scripted",
      model: "scripted",
      contextTokens: 200_000,
      softCapTokens: 170_000,
      cacheTtlMs: 300_000,
    }),
};

const PLACEHOLDER = "Go.";

/** Drives one run until it ends or waits on a person or a message, and reads what it came to. */
export async function runScripted(
  director: AgentDirector,
  /** The model's replies, in order, or a function answering each request. */
  script: InferenceScriptedOptions["script"],
  options: ScriptedRunOptions = {},
): Promise<ScriptedRun> {
  const {
    content = PLACEHOLDER,
    conversation,
    labels,
    adapters,
    served,
    onError = () => undefined,
  } = options;
  const scripted = createInferenceScripted({ script });
  const inference: Inference = {
    async complete(input, context, signal) {
      const result = await scripted.complete(input, context, signal);
      if (!result.ok || served === undefined) return result;
      const source = { sourceId: input.source.sourceId, model: served() };
      return { ok: true, output: { ...result.output, served: source } };
    },
  };
  await using runtime = createLocalRuntime({
    ports: {
      inference,
      tools: createToolsFromHandlers({ tools: coreTools(director) }),
      ...moduleAdapters(adapters ?? QUIET, onError),
    },
  });
  const report = await runtime.run(coreDirector(director), {
    input: conversation === undefined ? content : { content, conversation },
    ...(labels === undefined ? {} : { labels }),
  });
  return {
    status: report.status,
    output: report.output,
    failure: report.error,
    conversation: report.state.conversation.map((entry) => entry.turn),
    events: await runtime.events(report.runId),
  };
}
