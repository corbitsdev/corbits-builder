// A provider that answers from a script instead of a network, for tests of everything above the
// provider port.
import {
  createInferenceScripted,
  type InferenceScriptedOptions,
} from "@corbits-experimental/core-adapter-inference-scripted";
import type { PortContext } from "@corbits-experimental/core-protocol";
import type { OnDelta, Provider } from "./types.ts";

/** The model's replies, in order, or a function answering each request. */
export type Script = InferenceScriptedOptions["script"];

/**
 * Replies come from `script` as they are, with no retry or resampling: a scripted failure is the
 * failure a call answers. Calls share one script, so an array answers them in order; each call's
 * deltas go to that call's `onDelta`, as attempt 0.
 */
export function scriptedProvider(script: Script): Provider {
  // The scripted adapter hands each delta the context of its call, which tells concurrent calls
  // apart.
  const listeners = new WeakMap<PortContext, OnDelta>();
  const inference = createInferenceScripted({
    script,
    onDelta: (delta, context) => listeners.get(context)?.(delta, 0),
  });
  return {
    async complete(input, context, signal, onDelta) {
      listeners.set(context, onDelta);
      const result = await inference.complete(input, context, signal);
      if (!result.ok) return result;
      const { sourceId, model } = input.source;
      const served = model === undefined ? { sourceId } : { sourceId, model };
      return { ok: true, output: { ...result.output, served } };
    },
  };
}
