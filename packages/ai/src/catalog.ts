export type CustomApi = "openai-compatible" | "openai-responses" | "anthropic";
export type Effort = "low" | "medium" | "high" | "max";
export type Tier = "low" | "medium" | "high" | "max";
export type RoleBinding = { provider: string; model: string; effort: Effort };
export type Tiers = {
  low: RoleBinding;
  medium: RoleBinding;
  high: RoleBinding;
  max: RoleBinding;
};

export type ShippedProvider = Readonly<{
  id: string;
  /** The catalog plugin a connection names; also the inference adapter, except for logins. */
  plugin: string;
  kind: "api_key" | "login";
  label: string;
  hint: string;
  baseURL: string;
  /** Tokens one call reads and writes, the same for every model listed. */
  contextWindow: number;
  models: readonly Readonly<{ id: string; label: string }>[];
}>;

// The providers a person can connect, as Builder offers them.
export const MODEL_PROVIDERS: readonly ShippedProvider[] = [
  {
    id: "openai",
    plugin: "openai-responses",
    kind: "api_key",
    label: "OpenAI",
    hint: "An OpenAI API key.",
    baseURL: "https://api.openai.com/v1",
    contextWindow: 1_000_000,
    models: [
      { id: "gpt-6.2-astra", label: "GPT-6.2 Astra" },
      { id: "gpt-6.2-sol", label: "GPT-6.2 Sol" },
      { id: "gpt-6-astra", label: "GPT-6 Astra" },
      { id: "gpt-6.1-sol", label: "GPT-6.1 Sol" },
      { id: "gpt-6.1-terra", label: "GPT-6.1 Terra" },
      { id: "gpt-6-luna", label: "GPT-6 Luna" },
    ],
  },
  {
    id: "anthropic",
    plugin: "anthropic",
    kind: "api_key",
    label: "Anthropic",
    hint: "An Anthropic API key.",
    baseURL: "https://api.anthropic.com",
    contextWindow: 1_000_000,
    models: [
      { id: "claude-fable-5-1", label: "Claude Fable 5.1" },
      { id: "claude-opus-5-5", label: "Claude Opus 5.5" },
      { id: "claude-sonnet-5-5", label: "Claude Sonnet 5.5" },
      { id: "claude-haiku-5-5", label: "Claude Haiku 5.5" },
    ],
  },
  {
    id: "google",
    plugin: "google-genai",
    kind: "api_key",
    label: "Google",
    hint: "A Gemini API key.",
    baseURL: "https://generativelanguage.googleapis.com",
    contextWindow: 1_048_576,
    models: [
      { id: "gemini-4-argon", label: "Gemini 4 Argon" },
      { id: "gemini-3.8-flash", label: "Gemini 3.8 Flash" },
      { id: "gemini-3.5-flash-lite", label: "Gemini 3.5 Flash-Lite" },
    ],
  },
  {
    id: "codex",
    plugin: "codex",
    kind: "login",
    label: "ChatGPT",
    hint: "Your ChatGPT subscription, signed in through OpenAI.",
    baseURL: "https://chatgpt.com/backend-api",
    contextWindow: 1_000_000,
    models: [
      { id: "gpt-6.2-astra", label: "gpt-6.2-astra" },
      { id: "gpt-6.2-sol", label: "gpt-6.2-sol" },
      { id: "gpt-6.1-sol", label: "gpt-6.1-sol" },
      { id: "gpt-6-luna", label: "gpt-6-luna" },
    ],
  },
];

export const CUSTOM_APIS: Readonly<Record<CustomApi, string>> = {
  "openai-compatible": "OpenAI Chat Completions",
  "openai-responses": "OpenAI Responses",
  anthropic: "Anthropic Messages",
};

export const EFFORTS: readonly { id: Effort; label: string }[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "max", label: "Max" },
];
export const TIERS: readonly { id: Tier; label: string }[] = [
  { id: "low", label: "Low" },
  { id: "medium", label: "Medium" },
  { id: "high", label: "High" },
  { id: "max", label: "Max" },
];

/** Builder is one agent, so there is one model setting; its agents run on the same tier. */
export const ROLES = [
  {
    id: "builder",
    label: "Builder",
    hint: "Talks with you and does the work.",
    tier: "high" as Tier,
  },
];
export const AGENT_TIER: Tier = "high";

export type Profile = { id: string; label: string; hint: string; tiers: Tiers };

function bind(
  provider: string,
  entry: readonly [model: string, effort: Effort],
): RoleBinding {
  const [model, effort] = entry;
  return { provider, model, effort };
}

function shipped(
  name: string,
  provider: string,
  label: string,
  hint: string,
  tiers: Record<Tier, readonly [model: string, effort: Effort]>,
): Profile {
  return {
    id: `${name}_default`,
    label: `${label} Default`,
    hint,
    tiers: {
      low: bind(provider, tiers.low),
      medium: bind(provider, tiers.medium),
      high: bind(provider, tiers.high),
      max: bind(provider, tiers.max),
    },
  };
}

export const PROFILES: readonly Profile[] = [
  shipped(
    "anthropic",
    "anthropic",
    "Anthropic",
    "Opus does the work; Haiku and Sonnet help.",
    {
      low: ["claude-haiku-5-5", "medium"],
      medium: ["claude-sonnet-5-5", "medium"],
      high: ["claude-opus-5-5", "medium"],
      max: ["claude-opus-5-5", "high"],
    },
  ),
  shipped("openai", "openai", "OpenAI", "GPT-6.2 Sol does the work.", {
    low: ["gpt-6-luna", "medium"],
    medium: ["gpt-6.2-sol", "medium"],
    high: ["gpt-6.2-sol", "medium"],
    max: ["gpt-6.2-astra", "high"],
  }),
  shipped("codex", "codex", "ChatGPT", "GPT-6.2 Sol does the work.", {
    low: ["gpt-6-luna", "medium"],
    medium: ["gpt-6.2-sol", "medium"],
    high: ["gpt-6.2-sol", "medium"],
    max: ["gpt-6.2-astra", "high"],
  }),
  shipped("google", "google", "Google", "Argon does the work.", {
    low: ["gemini-3.5-flash-lite", "medium"],
    medium: ["gemini-3.8-flash", "medium"],
    high: ["gemini-4-argon", "medium"],
    max: ["gemini-4-argon", "max"],
  }),
];

/** Known model capabilities a person can pick as a preset for any custom or self-hosted endpoint. */
export type ModelPreset = Readonly<{
  id: string;
  label: string;
  family: string;
  api: CustomApi;
  contextWindow: number;
  maxOutputTokens?: number;
  efforts?: readonly Effort[];
}>;

// Top ~25 open-weight and hosted models so custom endpoints can pick a preset or leave blank for provider defaults.
export const MODEL_PRESETS: readonly ModelPreset[] = [
  // Qwen (Alibaba)
  {
    id: "qwen3-coder-480b",
    label: "Qwen3-Coder 480B",
    family: "Qwen",
    api: "openai-compatible",
    contextWindow: 262_144,
    maxOutputTokens: 65_536,
    efforts: ["low", "medium", "high", "max"],
  },
  {
    id: "qwen3-235b-a22b",
    label: "Qwen3 235B A22B",
    family: "Qwen",
    api: "openai-compatible",
    contextWindow: 262_144,
    maxOutputTokens: 65_536,
    efforts: ["low", "medium", "high", "max"],
  },
  {
    id: "qwen3-32b",
    label: "Qwen3 32B",
    family: "Qwen",
    api: "openai-compatible",
    contextWindow: 131_072,
    maxOutputTokens: 32_768,
    efforts: ["low", "medium", "high"],
  },
  {
    id: "qwen3-30b-a3b",
    label: "Qwen3 30B A3B",
    family: "Qwen",
    api: "openai-compatible",
    contextWindow: 262_144,
    maxOutputTokens: 32_768,
    efforts: ["low", "medium", "high"],
  },
  {
    id: "qwen3.5-35b-a3b",
    label: "Qwen3.5 35B A3B",
    family: "Qwen",
    api: "openai-compatible",
    contextWindow: 262_144,
    maxOutputTokens: 65_536,
    efforts: ["low", "medium", "high", "max"],
  },
  // DeepSeek
  {
    id: "deepseek-r1",
    label: "DeepSeek R1",
    family: "DeepSeek",
    api: "openai-compatible",
    contextWindow: 128_000,
    maxOutputTokens: 32_768,
    efforts: ["low", "medium", "high"],
  },
  {
    id: "deepseek-v3",
    label: "DeepSeek V3",
    family: "DeepSeek",
    api: "openai-compatible",
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
  },
  {
    id: "deepseek-v3.2",
    label: "DeepSeek V3.2",
    family: "DeepSeek",
    api: "openai-compatible",
    contextWindow: 128_000,
    maxOutputTokens: 32_768,
    efforts: ["low", "medium", "high"],
  },
  // Meta Llama 4
  {
    id: "llama-4-maverick",
    label: "Llama 4 Maverick",
    family: "Meta",
    api: "openai-compatible",
    contextWindow: 1_000_000,
    maxOutputTokens: 32_768,
  },
  {
    id: "llama-4-scout",
    label: "Llama 4 Scout",
    family: "Meta",
    api: "openai-compatible",
    contextWindow: 10_000_000,
    maxOutputTokens: 16_384,
  },
  // OpenAI Open-Weight
  {
    id: "gpt-oss-120b",
    label: "gpt-oss-120b",
    family: "OpenAI Open",
    api: "openai-compatible",
    contextWindow: 131_072,
    maxOutputTokens: 32_768,
    efforts: ["low", "medium", "high"],
  },
  {
    id: "gpt-oss-20b",
    label: "gpt-oss-20b",
    family: "OpenAI Open",
    api: "openai-compatible",
    contextWindow: 131_072,
    maxOutputTokens: 16_384,
    efforts: ["low", "medium", "high"],
  },
  // Mistral / Devstral
  {
    id: "devstral-medium-2",
    label: "Devstral Medium 2",
    family: "Mistral",
    api: "openai-compatible",
    contextWindow: 256_000,
    maxOutputTokens: 65_536,
  },
  {
    id: "devstral-small-2",
    label: "Devstral Small 2",
    family: "Mistral",
    api: "openai-compatible",
    contextWindow: 256_000,
    maxOutputTokens: 65_536,
  },
  {
    id: "mistral-large-2",
    label: "Mistral Large 2",
    family: "Mistral",
    api: "openai-compatible",
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
  },
  // Moonshot Kimi
  {
    id: "kimi-k2",
    label: "Kimi K2",
    family: "Moonshot",
    api: "openai-compatible",
    contextWindow: 262_144,
    maxOutputTokens: 65_536,
    efforts: ["low", "medium", "high"],
  },
  // Z.ai GLM
  {
    id: "glm-4.6",
    label: "GLM-4.6",
    family: "Z.ai",
    api: "openai-compatible",
    contextWindow: 200_000,
    maxOutputTokens: 32_768,
    efforts: ["low", "medium", "high", "max"],
  },
  {
    id: "glm-4.5",
    label: "GLM-4.5",
    family: "Z.ai",
    api: "openai-compatible",
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
    efforts: ["low", "medium", "high"],
  },
  // MiniMax
  {
    id: "minimax-m3",
    label: "MiniMax M3",
    family: "MiniMax",
    api: "openai-compatible",
    contextWindow: 1_000_000,
    maxOutputTokens: 65_536,
    efforts: ["low", "medium", "high"],
  },
  // Google Gemma
  {
    id: "gemma-3-27b",
    label: "Gemma 3 27B",
    family: "Google Open",
    api: "openai-compatible",
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
  },
  {
    id: "gemma-3-12b",
    label: "Gemma 3 12B",
    family: "Google Open",
    api: "openai-compatible",
    contextWindow: 128_000,
    maxOutputTokens: 8_192,
  },
  // Commercial via proxy/gateway (OpenRouter, LiteLLM, Azure, Bedrock)
  {
    id: "claude-opus-5-5",
    label: "Claude Opus 5.5",
    family: "Anthropic",
    api: "anthropic",
    contextWindow: 1_000_000,
    maxOutputTokens: 32_000,
    efforts: ["low", "medium", "high", "max"],
  },
  {
    id: "claude-sonnet-5-5",
    label: "Claude Sonnet 5.5",
    family: "Anthropic",
    api: "anthropic",
    contextWindow: 1_000_000,
    maxOutputTokens: 32_000,
    efforts: ["low", "medium", "high", "max"],
  },
  {
    id: "gpt-6.2-astra",
    label: "GPT-6.2 Astra",
    family: "OpenAI",
    api: "openai-responses",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    efforts: ["low", "medium", "high", "max"],
  },
  {
    id: "gpt-6.2-sol",
    label: "GPT-6.2 Sol",
    family: "OpenAI",
    api: "openai-responses",
    contextWindow: 1_000_000,
    maxOutputTokens: 128_000,
    efforts: ["low", "medium", "high", "max"],
  },
  {
    id: "gemini-4-argon",
    label: "Gemini 4 Argon",
    family: "Google",
    api: "openai-compatible",
    contextWindow: 1_048_576,
    maxOutputTokens: 65_536,
    efforts: ["low", "medium", "high", "max"],
  },
  {
    id: "grok-4",
    label: "Grok 4",
    family: "xAI",
    api: "openai-responses",
    contextWindow: 500_000,
    maxOutputTokens: 65_536,
    efforts: ["low", "medium", "high"],
  },
  // OpenRouter curated models
  {
    id: "anthropic/claude-sonnet-4",
    label: "Claude Sonnet 4 (OpenRouter)",
    family: "OpenRouter",
    api: "openai-compatible",
    contextWindow: 200_000,
    maxOutputTokens: 64_000,
    efforts: ["low", "medium", "high", "max"],
  },
  {
    id: "openai/gpt-4.1",
    label: "GPT-4.1 (OpenRouter)",
    family: "OpenRouter",
    api: "openai-compatible",
    contextWindow: 1_047_576,
    maxOutputTokens: 32_768,
  },
  {
    id: "qwen/qwen3-coder",
    label: "Qwen3-Coder (OpenRouter)",
    family: "OpenRouter",
    api: "openai-compatible",
    contextWindow: 262_144,
    maxOutputTokens: 65_536,
    efforts: ["low", "medium", "high", "max"],
  },
  // Hugging Face Inference curated models
  {
    id: "deepseek-ai/DeepSeek-V3-0324",
    label: "DeepSeek V3 0324 (Hugging Face)",
    family: "Hugging Face",
    api: "openai-compatible",
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
  },
  {
    id: "Qwen/Qwen2.5-Coder-32B-Instruct",
    label: "Qwen2.5-Coder 32B Instruct (Hugging Face)",
    family: "Hugging Face",
    api: "openai-compatible",
    contextWindow: 131_072,
    maxOutputTokens: 16_384,
  },
  // Fireworks AI curated models
  {
    id: "accounts/fireworks/models/deepseek-v3",
    label: "DeepSeek V3 (Fireworks)",
    family: "Fireworks AI",
    api: "openai-compatible",
    contextWindow: 128_000,
    maxOutputTokens: 16_384,
  },
  {
    id: "accounts/fireworks/models/qwen3-235b-a22b",
    label: "Qwen3 235B A22B (Fireworks)",
    family: "Fireworks AI",
    api: "openai-compatible",
    contextWindow: 262_144,
    maxOutputTokens: 65_536,
    efforts: ["low", "medium", "high", "max"],
  },
];

export type ProviderPresetModel = Readonly<{
  id: string;
  label: string;
  contextWindow: number;
  maxOutputTokens?: number;
  efforts?: readonly Effort[];
}>;

/** Curated hosted gateway and inference provider presets with default models. */
export type ProviderPreset = Readonly<{
  id: string;
  label: string;
  hint: string;
  api: CustomApi;
  baseURL: string;
  oauthLogin?: boolean;
  models: readonly ProviderPresetModel[];
}>;

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: "openrouter",
    label: "OpenRouter",
    hint: "Route across models with one API key or OpenRouter OAuth.",
    api: "openai-compatible",
    baseURL: "https://openrouter.ai/api/v1",
    oauthLogin: true,
    models: [
      {
        id: "anthropic/claude-sonnet-4",
        label: "Claude Sonnet 4",
        contextWindow: 200_000,
        maxOutputTokens: 64_000,
        efforts: ["low", "medium", "high", "max"],
      },
      {
        id: "openai/gpt-4.1",
        label: "GPT-4.1",
        contextWindow: 1_047_576,
        maxOutputTokens: 32_768,
      },
      {
        id: "qwen/qwen3-coder",
        label: "Qwen3-Coder",
        contextWindow: 262_144,
        maxOutputTokens: 65_536,
        efforts: ["low", "medium", "high", "max"],
      },
    ],
  },
  {
    id: "huggingface",
    label: "Hugging Face Inference",
    hint: "Open-weight models through the Hugging Face Inference Router.",
    api: "openai-compatible",
    baseURL: "https://router.huggingface.co/v1",
    oauthLogin: true,
    models: [
      {
        id: "deepseek-ai/DeepSeek-V3-0324",
        label: "DeepSeek V3 0324",
        contextWindow: 128_000,
        maxOutputTokens: 16_384,
      },
      {
        id: "Qwen/Qwen2.5-Coder-32B-Instruct",
        label: "Qwen2.5-Coder 32B Instruct",
        contextWindow: 131_072,
        maxOutputTokens: 16_384,
      },
    ],
  },
  {
    id: "fireworks",
    label: "Fireworks AI",
    hint: "Fast serverless inference for open-weight models.",
    api: "openai-compatible",
    baseURL: "https://api.fireworks.ai/inference/v1",
    models: [
      {
        id: "accounts/fireworks/models/deepseek-v3",
        label: "DeepSeek V3",
        contextWindow: 128_000,
        maxOutputTokens: 16_384,
      },
      {
        id: "accounts/fireworks/models/qwen3-235b-a22b",
        label: "Qwen3 235B A22B",
        contextWindow: 262_144,
        maxOutputTokens: 65_536,
        efforts: ["low", "medium", "high", "max"],
      },
    ],
  },
  {
    id: "opencode-go",
    label: "OpenCode Go",
    hint: "OpenCode Go hosted coding models.",
    api: "openai-compatible",
    baseURL: "https://opencode.ai/zen/go/v1",
    models: [
      {
        id: "glm-4.6",
        label: "GLM-4.6",
        contextWindow: 200_000,
        maxOutputTokens: 32_768,
        efforts: ["low", "medium", "high", "max"],
      },
      {
        id: "kimi-k2",
        label: "Kimi K2",
        contextWindow: 262_144,
        maxOutputTokens: 65_536,
        efforts: ["low", "medium", "high"],
      },
      {
        id: "qwen3-coder-480b",
        label: "Qwen3-Coder 480B",
        contextWindow: 262_144,
        maxOutputTokens: 65_536,
        efforts: ["low", "medium", "high", "max"],
      },
    ],
  },
  {
    id: "opencode-zen",
    label: "OpenCode Zen",
    hint: "Kimi, GLM, MiniMax and DeepSeek models through OpenCode Zen.",
    api: "openai-compatible",
    baseURL: "https://opencode.ai/inference/openai/v1",
    models: [],
  },
  {
    id: "opencode-zen-anthropic",
    label: "OpenCode Zen Claude",
    hint: "Claude and Qwen models through OpenCode Zen.",
    api: "anthropic",
    baseURL: "https://opencode.ai/inference/anthropic",
    models: [
      {
        id: "claude-haiku-5-5",
        label: "Claude Haiku 5.5",
        contextWindow: 1_000_000,
        efforts: ["low", "medium", "high", "max"],
      },
    ],
  },
  {
    id: "opencode-zen-responses",
    label: "OpenCode Zen GPT",
    hint: "GPT and Grok models through OpenCode Zen.",
    api: "openai-responses",
    baseURL: "https://opencode.ai/inference/openai/v1",
    models: [
      {
        id: "gpt-6-luna",
        label: "GPT-6 Luna",
        contextWindow: 1_000_000,
        efforts: ["low", "medium", "high", "max"],
      },
    ],
  },
];

/** How much of a model's window the agent may use, when a shipped model does not say. */
export const DEFAULT_MAX_OUTPUT_TOKENS = 32_000;
