// The dispatch from a binding's kind to its wire, behind the shared sampling loop.
import type { Fetch } from "@corbits-experimental/core-adapter-kit";
import type { Provider, ProviderBinding } from "./types.ts";
import { anthropicWire } from "./kinds/anthropic.ts";
import { googleGenaiWire } from "./kinds/google-genai/index.ts";
import { openaiCompatibleWire } from "./kinds/openai-compatible.ts";
import { responsesWire } from "./responses/index.ts";
import { sampledProvider } from "./sampling.ts";

/** The provider a binding names; `fetch` is the transport a test records or replays. */
export function createProvider(
  binding: ProviderBinding,
  fetch?: Fetch,
): Provider {
  switch (binding.kind) {
    case "anthropic":
      return sampledProvider(binding, anthropicWire(binding), fetch);
    case "openai-compatible":
      return sampledProvider(binding, openaiCompatibleWire(binding), fetch);
    case "google-genai":
      return sampledProvider(binding, googleGenaiWire(binding), fetch);
    case "openai-responses":
    case "codex":
    case "xai":
      return sampledProvider(
        binding,
        responsesWire(binding, binding.kind),
        fetch,
      );
  }
}
