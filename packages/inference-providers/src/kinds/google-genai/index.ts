// Gemini's generative language API, written on the kit's `providerCall` as Core has no adapter
// for it.
import { providerCall } from "@corbits-experimental/core-adapter-kit";
import type { ProviderBinding } from "../../types.ts";
import {
  freshSeed,
  RESAMPLE_PRESENCE_PENALTY,
  type Json,
  type WireCall,
} from "../../wire.ts";
import { buildBody } from "./request.ts";
import { GeminiStream } from "./stream.ts";

export const GOOGLE_BASE_URL = "https://generativelanguage.googleapis.com";

function credentialHeaders(binding: ProviderBinding): Record<string, string> {
  const { credential } = binding;
  if (credential.type === "api-key")
    return { "x-goog-api-key": credential.value };
  if (credential.type === "bearer")
    return { authorization: `Bearer ${credential.value}` };
  return {};
}

// A resample draws another seed and penalises what the model already said.
function resampleConfig(resample: number): Json {
  if (resample === 0) return {};
  return { seed: freshSeed(), presencePenalty: RESAMPLE_PRESENCE_PENALTY };
}

export function googleGenaiWire(binding: ProviderBinding): WireCall {
  const base = (binding.baseUrl ?? GOOGLE_BASE_URL).replace(/\/+$/u, "");
  const model = encodeURIComponent(binding.model);
  const url = `${base}/v1beta/models/${model}:streamGenerateContent?alt=sse`;
  const secrets =
    binding.credential.type === "none" ? [] : [binding.credential.value];
  return ({ input, context, signal, fetch, emit, resample }) => {
    const complete = providerCall({
      provider: "google",
      url,
      headers: {
        "content-type": "application/json",
        ...credentialHeaders(binding),
      },
      secrets,
      defaultModel: binding.model,
      fetch,
      body: (request, name, media) =>
        buildBody(request, name, media, resampleConfig(resample)),
      stream: (name, delta) => new GeminiStream(name, delta),
      onDelta: (delta) => {
        emit(delta);
      },
    });
    return complete(input, context, signal);
  };
}
