import { wording } from "../../../config.ts";
import type { CustomDraftPrefill } from "./custom-providers.model.ts";

const copy = wording.providers;

export type OAuthGatewayPreset = {
  id: "openrouter" | "huggingface";
  plugin: "openrouter" | "huggingface";
  label: string;
  hint: string;
  fallbackHint: string;
  fallbackAction: string;
  prefill: CustomDraftPrefill;
};

export type GatewayPreset = {
  id: string;
  label: string;
  hint: string;
  prefill: CustomDraftPrefill;
};

export const OAUTH_GATEWAY_PRESETS: readonly OAuthGatewayPreset[] = [
  {
    id: "openrouter",
    plugin: "openrouter",
    label: "OpenRouter",
    hint: "Route across 200+ models with one click or an API key",
    fallbackHint: copy.oauthFallbackHint("OpenRouter"),
    fallbackAction: copy.useApiKey,
    prefill: {
      name: "OpenRouter",
      api: "openai-compatible",
      baseUrl: "https://openrouter.ai/api/v1",
      keyless: false,
      model: { id: "anthropic/claude-sonnet-4" },
    },
  },
  {
    id: "huggingface",
    plugin: "huggingface",
    label: "Hugging Face",
    hint: "Open-weight models on the Hugging Face Inference Router",
    fallbackHint: copy.oauthTokenFallbackHint("Hugging Face"),
    fallbackAction: copy.useApiToken,
    prefill: {
      name: "Hugging Face",
      api: "openai-compatible",
      baseUrl: "https://router.huggingface.co/v1",
      keyless: false,
      model: { id: "deepseek-ai/DeepSeek-V3-0324" },
    },
  },
];

export const GATEWAY_PRESETS: readonly GatewayPreset[] = [
  {
    id: "xai",
    label: "xAI",
    hint: "Grok models with an xAI API key",
    prefill: {
      name: "xAI",
      api: "openai-responses",
      baseUrl: "https://api.x.ai/v1",
      keyless: false,
      model: { id: "grok-4.7", contextWindow: "500000" },
    },
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    hint: "Fast serverless inference for open-weight models",
    prefill: {
      name: "Fireworks AI",
      api: "openai-compatible",
      baseUrl: "https://api.fireworks.ai/inference/v1",
      keyless: false,
      model: { id: "accounts/fireworks/models/deepseek-v3p1" },
    },
  },
  {
    id: "opencode-go",
    label: "OpenCode Go",
    hint: "OpenCode Go hosted coding models",
    prefill: {
      name: "OpenCode Go",
      api: "openai-compatible",
      baseUrl: "https://opencode.ai/zen/go/v1",
      keyless: false,
      model: { id: "glm-5" },
    },
  },
  {
    id: "opencode-zen",
    label: "OpenCode Zen",
    hint: "Kimi, GLM, MiniMax and DeepSeek models through OpenCode Zen",
    prefill: {
      name: "OpenCode Zen",
      api: "openai-compatible",
      baseUrl: "https://opencode.ai/inference/openai/v1",
      keyless: false,
    },
  },
  {
    id: "opencode-zen-anthropic",
    label: "OpenCode Zen Claude",
    hint: "Claude and Qwen models through OpenCode Zen",
    prefill: {
      name: "OpenCode Zen Claude",
      api: "anthropic",
      baseUrl: "https://opencode.ai/inference/anthropic",
      keyless: false,
      model: { id: "claude-haiku-5-5" },
    },
  },
  {
    id: "opencode-zen-responses",
    label: "OpenCode Zen GPT",
    hint: "GPT and Grok models through OpenCode Zen",
    prefill: {
      name: "OpenCode Zen GPT",
      api: "openai-responses",
      baseUrl: "https://opencode.ai/inference/openai/v1",
      keyless: false,
      model: { id: "gpt-6-luna" },
    },
  },
  {
    id: "preset-deepseek",
    label: "DeepSeek",
    hint: "DeepSeek Chat and Reasoner models",
    prefill: {
      name: "DeepSeek",
      api: "openai-compatible",
      baseUrl: "https://api.deepseek.com/v1",
      keyless: false,
    },
  },
  {
    id: "preset-nebius",
    label: "Nebius / Qwen",
    hint: "Hosted Qwen, Llama, and open-weight models",
    prefill: {
      name: "Nebius",
      api: "openai-compatible",
      baseUrl: "https://api.studio.nebius.com/v1",
      keyless: false,
    },
  },
  {
    id: "preset-ollama",
    label: "Ollama / Local",
    hint: "Local models running on this machine",
    prefill: {
      name: "Ollama",
      api: "openai-compatible",
      baseUrl: "http://localhost:11434/v1",
      keyless: true,
    },
  },
];

export const OAUTH_GATEWAY_BY_ID = new Map(
  OAUTH_GATEWAY_PRESETS.map((preset) => [preset.id, preset]),
);

export const GATEWAY_PRESET_BY_ID = new Map(
  GATEWAY_PRESETS.map((preset) => [preset.id, preset]),
);

export function isDirectCustomTileId(
  id: string | null | undefined,
  customEndpointId: string,
): boolean {
  return (
    id === customEndpointId ||
    (id !== null && id !== undefined && GATEWAY_PRESET_BY_ID.has(id))
  );
}

export function findOAuthGateway(
  providerId: string | undefined,
  chosenId: string | null,
  endpointFallbackId: string | null,
): OAuthGatewayPreset | undefined {
  if (
    providerId !== undefined ||
    endpointFallbackId !== null ||
    chosenId === null
  ) {
    return undefined;
  }
  if (chosenId !== "openrouter" && chosenId !== "huggingface") {
    return undefined;
  }
  return OAUTH_GATEWAY_BY_ID.get(chosenId);
}
