// OpenAI Chat Completions endpoints (a person's own server or a relay), on Core's adapter. A
// resample asks for another seed and penalises what the model already said.
import { createInferenceOpenai } from "@corbits-experimental/core-adapter-inference-openai";
import type { ProviderBinding } from "../types.ts";
import {
  resampleOptions,
  rewritingBody,
  rewritingHeaders,
  type WireCall,
} from "../wire.ts";

export function openaiCompatibleWire(binding: ProviderBinding): WireCall {
  const { credential } = binding;
  const apiKey = credential.type === "none" ? "" : credential.value;
  return async ({ input, context, signal, fetch, emit, resample }) => {
    const extra = resampleOptions(resample);
    let send = rewritingBody(fetch, (body) => ({ ...body, ...extra }));
    if (credential.type === "none") {
      send = rewritingHeaders(send, (headers) => {
        headers.delete("authorization");
      });
    }
    const inference = createInferenceOpenai({
      apiKey,
      ...(binding.baseUrl === undefined ? {} : { baseUrl: binding.baseUrl }),
      fetch: send,
      defaultModel: binding.model,
      onDelta: (delta) => {
        emit(delta);
      },
    });
    return inference.complete(input, context, signal);
  };
}
