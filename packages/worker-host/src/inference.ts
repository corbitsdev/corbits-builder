import type {
  Provider,
  ProviderBinding,
} from "@corbits-builder/inference-providers";
import {
  aborted,
  failed,
  type Inference,
} from "@corbits-experimental/core-protocol";
import type { InferenceDeltaSink, ModelBinding } from "./contract.ts";
import { deltaFrames } from "./deltas.ts";
import { runRefOf } from "@corbits-builder/agent-runtime";

export type InferencePortOptions = {
  readonly models: ModelBinding;
  readonly deltas: InferenceDeltaSink;
  readonly provider: (binding: ProviderBinding) => Provider;
  onError(error: unknown, runId?: string): void;
};

/**
 * Core's inference port: the provider, model and key are bound per call from the run's logical
 * source, so a model change applies to running agents and never changes a director's hash.
 */
export function inferencePort(options: InferencePortOptions): Inference {
  const { models, deltas, provider, onError } = options;
  return {
    async complete(input, context, signal) {
      if (signal.aborted) return aborted();
      const run = runRefOf(context);
      let binding: ProviderBinding;
      try {
        binding = await models.bind(run, input.source, signal);
      } catch (error) {
        if (signal.aborted) return aborted();
        // The binding's own message may name settings or vault internals; the log gets it whole,
        // the run a fixed one.
        onError(error, run.runId);
        return failed({
          code: "model-unavailable",
          message: `no model could be bound for source ${input.source.sourceId}`,
          retryable: false,
        });
      }
      const frames = deltaFrames(deltas, {
        runId: run.runId,
        intentId: context.intentId,
      });
      try {
        return await provider(binding).complete(
          input,
          context,
          signal,
          (delta, attempt) => {
            frames.push(delta, attempt);
          },
        );
      } finally {
        frames.flush();
      }
    },
  };
}
