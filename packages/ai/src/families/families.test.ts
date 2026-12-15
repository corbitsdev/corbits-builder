import { describe, expect, test } from "bun:test";
import {
  bytesReader,
  createBlobsMemory,
  type PortContext,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import {
  AMAZON_FAMILY,
  ANTHROPIC_FAMILY,
  DEEPSEEK_FAMILY,
  DEFAULT_FAMILY,
  GLM_FAMILY,
  GOOGLE_FAMILY,
  KIMI_FAMILY,
  META_FAMILY,
  MINIMAX_FAMILY,
  MODEL_FAMILIES,
  OPENAI_FAMILY,
  QWEN_FAMILY,
  XAI_FAMILY,
  createOpenaiInference,
  getModelFamily,
  hasNativeSearch,
  modelContextWindow,
  modelFamily,
  modelFamilyProfile,
  modelMaxOutputTokens,
  modelWebCapabilities,
  normalizeCompatSse,
  resolveModelFamily,
  type Fetch,
  type Model,
  type ModelFamilyId,
  type ModelFamilyProfile,
} from "../index.ts";

const JsonObject = type("Record<string, unknown>");

function makeModel(
  provider: string,
  baseURL: string,
  model: string,
  extra: Partial<Model> = {},
): Model {
  return { provider, baseURL, model, key: "test-key", ...extra };
}

function makeContext(): PortContext {
  const blobs = createBlobsMemory();
  return {
    runId: "test-run",
    intentId: "test-intent",
    directorRef: "builder/test",
    bytes: bytesReader(blobs, "test-run"),
  };
}

const MATCHER_CASES: readonly [
  family: ModelFamilyId,
  profile: ModelFamilyProfile,
  samples: readonly string[],
][] = [
  [
    "anthropic",
    ANTHROPIC_FAMILY,
    [
      "claude-opus-5-5",
      "claude-sonnet-4",
      "anthropic/claude-sonnet-4",
      "us.anthropic.claude-3-7-sonnet",
    ],
  ],
  [
    "openai",
    OPENAI_FAMILY,
    [
      "gpt-6.2-sol",
      "openai/gpt-4.1",
      "o1-mini",
      "o3",
      "openai/o4-mini",
      "codex-mini-latest",
      "chatgpt-4o-latest",
    ],
  ],
  [
    "google",
    GOOGLE_FAMILY,
    [
      "gemini-4-argon",
      "google/gemini-2.5-pro",
      "gemma-3-27b",
      "google/gemma-3-12b",
    ],
  ],
  ["xai", XAI_FAMILY, ["grok-4", "x-ai/grok-4", "x-ai/grok-code-fast-1"]],
  [
    "qwen",
    QWEN_FAMILY,
    [
      "qwen3-coder-480b",
      "qwen4-max",
      "Qwen/Qwen3-235B-A22B",
      "qwen/qwen3-coder",
      "qwq:32b",
    ],
  ],
  [
    "kimi",
    KIMI_FAMILY,
    ["kimi-k2", "kimi-k2-thinking", "moonshotai/kimi-k2", "moonshot-v1-128k"],
  ],
  [
    "deepseek",
    DEEPSEEK_FAMILY,
    [
      "deepseek-reasoner",
      "deepseek-v3",
      "deepseek-ai/DeepSeek-V3-0324",
      "accounts/fireworks/models/deepseek-v3",
    ],
  ],
  [
    "glm",
    GLM_FAMILY,
    ["glm-4.6", "z-ai/glm-4.6", "chatglm3-6b", "zhipu/glm-4-plus"],
  ],
  [
    "minimax",
    MINIMAX_FAMILY,
    ["minimax-m3", "minimax/minimax-m1", "MiniMax-Text-01"],
  ],
  [
    "meta",
    META_FAMILY,
    [
      "llama-4-maverick",
      "meta-llama/Llama-4-Maverick-17B-128E-Instruct",
      "accounts/fireworks/models/llama4-maverick-instruct-basic",
      "meta/llama-3.1-405b",
    ],
  ],
  [
    "amazon",
    AMAZON_FAMILY,
    [
      "amazon/nova-pro-v1",
      "amazon.nova-premier-v1:0",
      "us.amazon.nova-lite-v1:0",
      "nova-pro",
    ],
  ],
  ["default", DEFAULT_FAMILY, ["devstral-medium-2", "custom-local-model", ""]],
];

describe("model family registry", () => {
  test("MODEL_FAMILIES registers all 12 unique families ending with default", () => {
    const ids = MODEL_FAMILIES.map((family) => family.id);
    expect(ids).toHaveLength(12);
    expect(new Set(ids).size).toBe(12);
    expect(ids.at(-1)).toBe("default");
    for (const family of MODEL_FAMILIES) {
      expect(getModelFamily(family.id)).toBe(family);
      expect(family.defaultContextWindow).toBeGreaterThan(0);
      expect(family.defaultMaxOutputTokens).toBeGreaterThan(0);
    }
  });

  for (const [id, profile, samples] of MATCHER_CASES) {
    test(`resolveModelFamily matches ${id} across provider ID formats`, () => {
      for (const sample of samples) {
        const resolved = resolveModelFamily(sample);
        expect(resolved.id).toBe(id);
        expect(resolved).toBe(profile);
      }
    });
  }
});

describe("models and adapters integration with resolveModelFamily", () => {
  test("models helpers fall back to family defaults and honor explicit overrides", () => {
    const kimi = makeModel(
      "openai-compatible",
      "https://opencode.ai/zen/go/v1",
      "kimi-k2",
    );
    expect(modelFamilyProfile(kimi)).toBe(KIMI_FAMILY);
    expect(modelContextWindow(kimi)).toBe(KIMI_FAMILY.defaultContextWindow);
    expect(modelMaxOutputTokens(kimi)).toBe(KIMI_FAMILY.defaultMaxOutputTokens);

    const overridden = makeModel(
      "openai-compatible",
      "https://opencode.ai/zen/go/v1",
      "kimi-k2",
      {
        contextWindow: 64_000,
        maxTokens: 8_192,
      },
    );
    expect(modelContextWindow(overridden)).toBe(64_000);
    expect(modelMaxOutputTokens(overridden)).toBe(8_192);
  });

  test("modelFamily and modelWebCapabilities behave uniformly across gateways, OAuth/PKCE, and direct APIs", () => {
    const directClaude = makeModel(
      "anthropic",
      "https://api.anthropic.com",
      "claude-opus-5-5",
    );
    expect(modelFamily(directClaude)).toBe("anthropic");
    expect(modelWebCapabilities(directClaude)).toEqual({
      webSearch: true,
      webFetch: true,
    });
    expect(hasNativeSearch(directClaude)).toBe(true);

    const codexLogin = makeModel(
      "codex",
      "https://chatgpt.com/backend-api",
      "gpt-6.2-sol",
    );
    expect(modelFamily(codexLogin)).toBe("openai");
    expect(modelWebCapabilities(codexLogin)).toEqual({
      webSearch: true,
      webFetch: true,
    });

    const openRouterMinimax = makeModel(
      "openai-compatible",
      "https://openrouter.ai/api/v1",
      "minimax/minimax-m3",
    );
    expect(modelFamily(openRouterMinimax)).toBe("minimax");
    expect(modelWebCapabilities(openRouterMinimax)).toEqual({
      webSearch: false,
      webFetch: false,
    });
    expect(hasNativeSearch(openRouterMinimax)).toBe(false);

    const openCodeZenAmazon = makeModel(
      "openai-compatible",
      "https://opencode.ai/zen/v1",
      "amazon/nova-pro-v1",
    );
    expect(modelFamily(openCodeZenAmazon)).toBe("amazon");
    expect(modelWebCapabilities(openCodeZenAmazon)).toEqual({
      webSearch: false,
      webFetch: false,
    });

    const hfLlama = makeModel(
      "openai-compatible",
      "https://router.huggingface.co/v1",
      "meta-llama/Llama-4-Scout",
    );
    expect(modelFamily(hfLlama)).toBe("llama");
    expect(modelWebCapabilities(hfLlama)).toEqual({
      webSearch: false,
      webFetch: false,
    });

    const selfHosted = makeModel(
      "openai-compatible",
      "http://127.0.0.1:8000/v1",
      "local-finetune-v1",
    );
    expect(modelFamily(selfHosted)).toBeUndefined();
    expect(resolveModelFamily(selfHosted.model)).toBe(DEFAULT_FAMILY);
  });
});

describe("uniform SSE and quirk application", () => {
  test("normalizeCompatSse honors normalizeSseChunk, stripNullToolCalls, and reasoningField", () => {
    const raw = JSON.stringify({
      choices: [
        {
          index: 0,
          delta: {
            role: null,
            tool_calls: null,
            reasoning_content: "",
            reasoning: "plan A",
            thinking: "plan B",
          },
        },
      ],
    });

    const bypassProfile: ModelFamilyProfile = {
      ...DEFAULT_FAMILY,
      normalizeSseChunk: false,
    };
    expect(normalizeCompatSse(raw, bypassProfile)).toBe(raw);

    const keepNullTools: ModelFamilyProfile = {
      ...GLM_FAMILY,
      stripNullToolCalls: false,
    };
    const kept = JSON.parse(normalizeCompatSse(raw, keepNullTools)) as {
      choices: [{ delta: Record<string, unknown> }];
    };
    expect(kept.choices[0].delta["tool_calls"]).toBeNull();
    expect(kept.choices[0].delta["role"]).toBeUndefined();
    expect(kept.choices[0].delta["reasoning_content"]).toBe("plan B");

    const openaiNormalized = JSON.parse(
      normalizeCompatSse(raw, OPENAI_FAMILY),
    ) as {
      choices: [{ delta: Record<string, unknown> }];
    };
    expect(openaiNormalized.choices[0].delta["tool_calls"]).toBeUndefined();
    expect(openaiNormalized.choices[0].delta["reasoning_content"]).toBe(
      "plan A",
    );
  });

  test("createOpenaiInference strips replay citations and normalizes SSE chunks for family profiles", async () => {
    let sentBody: Record<string, unknown> = {};
    const mockFetch: Fetch = async (_url, init) => {
      sentBody = JsonObject.assert(
        JSON.parse(typeof init?.body === "string" ? init.body : "{}"),
      );
      const payload = [
        JSON.stringify({
          id: "chatcmpl-2",
          model: "minimax/minimax-m3",
          choices: [
            {
              index: 0,
              delta: {
                role: null,
                tool_calls: null,
                reasoning_text: "checking",
                content: null,
              },
            },
          ],
        }),
        JSON.stringify({
          id: "chatcmpl-2",
          model: "minimax/minimax-m3",
          choices: [
            { index: 0, delta: { content: "Done" }, finish_reason: "stop" },
          ],
          usage: { prompt_tokens: 10, completion_tokens: 4 },
        }),
        "[DONE]",
      ]
        .map((chunk) => `data: ${chunk}\n\n`)
        .join("");
      return new Response(payload, {
        status: 200,
        headers: { "content-type": "text/event-stream" },
      });
    };

    const model = makeModel(
      "openai-compatible",
      "https://openrouter.ai/api/v1",
      "minimax/minimax-m3",
    );
    const inference = createOpenaiInference(model, { fetch: mockFetch });
    const turns: Turn[] = [
      {
        role: "user",
        at: "2026-01-01T00:00:00.000Z",
        content: [
          { type: "text", text: "Summarize" },
          {
            type: "citation",
            citedText: "stale quote",
            source: { uri: "https://example.com" },
          },
        ],
      },
    ];

    const result = await inference.complete(
      { source: { sourceId: "default", model: model.model }, turns, tools: [] },
      makeContext(),
      new AbortController().signal,
    );

    expect(result.ok).toBe(true);
    if (!result.ok) {
      throw new Error("expected inference completion to succeed");
    }
    expect(result.output.turn.content).toEqual([
      { type: "thinking", thinking: "checking" },
      { type: "text", text: "Done" },
    ]);
    expect(JSON.stringify(sentBody)).not.toContain("stale quote");
  });
});
