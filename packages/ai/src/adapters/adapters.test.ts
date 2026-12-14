import { describe, expect, test } from "bun:test";
import type { ProviderAdapter } from "@intx/inference";
import { loadAdapterRegistry } from "@intx/inference/providers";
import type { ConversationTurn, ImageBlock } from "@intx/types/runtime";
import { type } from "arktype";
import {
  adapterFamily,
  anthropicMaxTokensAdapter,
  customAdapter,
  gatewayHeaders,
  hasNativeSearch,
  modelFamily,
  modelWebCapabilities,
  nativeAdapter,
  normalizeCompatSse,
  openaiAdapter,
  openaiCompatibleAdapter,
  searchTools,
  xaiAdapter,
  type Model,
  type ModelFamily,
} from "../index.ts";

const JsonObject = type("Record<string, unknown>");

function makeModel(provider: string, baseURL: string, model: string): Model {
  return { provider, baseURL, model, key: "test-key" };
}

const SAMPLE_TURNS: ConversationTurn[] = [
  { role: "user", content: [{ type: "text", text: "Hello" }], timestamp: 1 },
];

type NativeFamily = NonNullable<ReturnType<typeof adapterFamily>>;

const NATIVE_CASES: readonly [label: string, model: Model, family: NativeFamily][] = [
  ["native OpenAI Responses", makeModel("openai-responses", "https://api.openai.com/v1", "gpt-6.2-sol"), "openai"],
  ["native ChatGPT Codex", makeModel("codex", "https://chatgpt.com/backend-api", "gpt-6.2-sol"), "openai"],
  ["native Anthropic", makeModel("anthropic", "https://api.anthropic.com", "claude-opus-5-5"), "anthropic"],
  ["native Google GenAI", makeModel("google-genai", "https://generativelanguage.googleapis.com", "gemini-4-argon"), "google"],
  ["native xAI", makeModel("openai-responses", "https://api.x.ai/v1", "grok-4"), "xai"],
];

const GATEWAY_CASES: readonly [label: string, model: Model, family: ModelFamily | undefined][] = [
  ["Nebius Qwen3", makeModel("openai-compatible", "https://api.studio.nebius.com/v1", "Qwen/Qwen3-235B-A22B"), "qwen"],
  ["OpenRouter Qwen3-Coder", makeModel("openai-compatible", "https://openrouter.ai/api/v1", "qwen/qwen3-coder"), "qwen"],
  ["Fireworks Qwen3", makeModel("openai-compatible", "https://api.fireworks.ai/inference/v1", "accounts/fireworks/models/qwen3-235b-a22b"), "qwen"],
  ["Hugging Face Qwen2.5", makeModel("openai-compatible", "https://router.huggingface.co/v1", "Qwen/Qwen2.5-Coder-32B-Instruct"), "qwen"],
  ["Ollama QwQ", makeModel("openai-compatible", "http://127.0.0.1:11434/v1", "qwq:32b"), "qwen"],
  ["OpenCode Go Qwen3", makeModel("openai-compatible", "https://opencode.ai/zen/go/v1", "qwen3-coder-480b"), "qwen"],
  ["DeepSeek API", makeModel("openai-compatible", "https://api.deepseek.com/v1", "deepseek-reasoner"), "deepseek"],
  ["OpenRouter DeepSeek R1", makeModel("openai-compatible", "https://openrouter.ai/api/v1", "deepseek/deepseek-r1"), "deepseek"],
  ["Fireworks DeepSeek V3", makeModel("openai-compatible", "https://api.fireworks.ai/inference/v1", "accounts/fireworks/models/deepseek-v3"), "deepseek"],
  ["Hugging Face DeepSeek V3", makeModel("openai-compatible", "https://router.huggingface.co/v1", "deepseek-ai/DeepSeek-V3-0324"), "deepseek"],
  ["Moonshot Kimi K2", makeModel("openai-compatible", "https://api.moonshot.ai/v1", "kimi-k2-thinking"), "kimi"],
  ["OpenRouter Kimi K2", makeModel("openai-compatible", "https://openrouter.ai/api/v1", "moonshotai/kimi-k2"), "kimi"],
  ["OpenCode Go Kimi K2", makeModel("openai-compatible", "https://opencode.ai/zen/go/v1", "kimi-k2"), "kimi"],
  ["OpenRouter Z.ai GLM-4.6", makeModel("openai-compatible", "https://openrouter.ai/api/v1", "z-ai/glm-4.6"), "glm"],
  ["OpenCode Go GLM-4.6", makeModel("openai-compatible", "https://opencode.ai/zen/go/v1", "glm-4.6"), "glm"],
  ["Hugging Face ChatGLM", makeModel("openai-compatible", "https://router.huggingface.co/v1", "THUDM/chatglm3-6b"), "glm"],
  ["Fireworks Llama 4", makeModel("openai-compatible", "https://api.fireworks.ai/inference/v1", "accounts/fireworks/models/llama4-maverick-instruct-basic"), "llama"],
  ["Hugging Face Meta-Llama", makeModel("openai-compatible", "https://router.huggingface.co/v1", "meta-llama/Llama-3.3-70B-Instruct"), "llama"],
  ["Ollama Llama 3.3", makeModel("openai-compatible", "http://127.0.0.1:11434/v1", "llama3.3:70b"), "llama"],
  ["OpenRouter Claude", makeModel("openai-compatible", "https://openrouter.ai/api/v1", "anthropic/claude-sonnet-4"), "anthropic"],
  ["OpenRouter GPT-4.1", makeModel("openai-compatible", "https://openrouter.ai/api/v1", "openai/gpt-4.1"), "openai"],
  ["OpenCode Zen Claude", makeModel("openai-compatible", "https://opencode.ai/zen/v1", "claude-sonnet-4"), "anthropic"],
  ["OpenCode Zen GPT-4.1", makeModel("openai-compatible", "https://opencode.ai/zen/v1", "gpt-4.1"), "openai"],
  ["OpenRouter Gemini", makeModel("openai-compatible", "https://openrouter.ai/api/v1", "google/gemini-2.5-pro"), "google"],
  ["OpenRouter Grok", makeModel("openai-compatible", "https://openrouter.ai/api/v1", "x-ai/grok-4"), "xai"],
  ["Unknown OpenAI-compatible", makeModel("openai-compatible", "https://example.invalid/v1", "devstral-medium-2"), undefined],
];

describe("model family detection and native search isolation", () => {
  for (const [label, model, family] of NATIVE_CASES) {
    test(`${label} resolves native search and family`, () => {
      expect(adapterFamily(model)).toBe(family);
      expect(modelFamily(model)).toBe(family);
      expect(hasNativeSearch(model)).toBe(true);
      expect(nativeAdapter(model, new Map<string, readonly ImageBlock[]>())).toBeDefined();
    });
  }

  for (const [label, model, family] of GATEWAY_CASES) {
    test(`${label} routes to custom adapter without native search`, () => {
      expect(adapterFamily(model)).toBeUndefined();
      expect(hasNativeSearch(model)).toBe(false);
      expect(nativeAdapter(model, new Map<string, readonly ImageBlock[]>())).toBeUndefined();
      expect(modelFamily(model)).toBe(family);
      expect(customAdapter(model)).toBeDefined();
    });
  }

  test("Anthropic proxy uses anthropicMaxTokensAdapter without native search", () => {
    const proxy = makeModel("anthropic", "https://litellm.internal.example/anthropic", "claude-sonnet-5-5");
    expect(adapterFamily(proxy)).toBeUndefined();
    expect(hasNativeSearch(proxy)).toBe(false);
    expect(modelFamily(proxy)).toBe("anthropic");
    expect(customAdapter(proxy)).toBe(anthropicMaxTokensAdapter);
  });

  test("modelFamily resolves each open-weight family distinctly", () => {
    const qwen = makeModel("openai-compatible", "https://api.studio.nebius.com/v1", "Qwen/Qwen3-32B");
    const deepseek = makeModel("openai-compatible", "https://api.deepseek.com/v1", "deepseek-v3");
    const kimi = makeModel("openai-compatible", "https://api.moonshot.ai/v1", "kimi-k2");
    const glm = makeModel("openai-compatible", "https://opencode.ai/zen/go/v1", "glm-4.6");
    const llama = makeModel("openai-compatible", "https://router.huggingface.co/v1", "meta-llama/Llama-4-Scout");

    expect(modelFamily(qwen)).toBe("qwen");
    expect(modelFamily(deepseek)).toBe("deepseek");
    expect(modelFamily(kimi)).toBe("kimi");
    expect(modelFamily(glm)).toBe("glm");
    expect(modelFamily(llama)).toBe("llama");
  });
});

describe("OpenAI-compatible SSE normalization and reasoning extraction", () => {
  test("strips null role and tool_calls from Nebius/vLLM chunks through real Interchange adapter", async () => {
    const registry = await loadAdapterRegistry([]);
    const base = registry.resolve({ sourceId: "main", provider: "openai-compatible", model: "Qwen/Qwen3-235B-A22B" });
    const wrapped = openaiCompatibleAdapter(base, "https://api.studio.nebius.com/v1");
    const chunk = JSON.stringify({
      id: "chatcmpl-1",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: { role: null, tool_calls: null, content: "Hello from Nebius" }, finish_reason: null }],
    });
    const events = wrapped.parseResponse(chunk);
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("inference.text.delta");
    if (events[0]?.type === "inference.text.delta") expect(events[0].data.token).toBe("Hello from Nebius");
  });

  test("parses reasoning_content without duplication and normalizes thinking field", async () => {
    const registry = await loadAdapterRegistry([]);
    const base = registry.resolve({ sourceId: "main", provider: "openai-compatible", model: "deepseek-reasoner" });
    const wrapped = openaiCompatibleAdapter(base, "https://api.deepseek.com/v1");
    const chunk = JSON.stringify({
      id: "chatcmpl-2",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: { role: null, reasoning_content: "step 1", content: null }, finish_reason: null }],
    });
    const events = wrapped.parseResponse(chunk);
    expect(events.filter((event) => event.type === "inference.thinking.delta")).toHaveLength(1);

    const altChunk = JSON.stringify({
      id: "chatcmpl-3",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: { thinking: "alt reasoning" }, finish_reason: null }],
    });
    expect(normalizeCompatSse(altChunk)).toContain("reasoning_content");
    expect(wrapped.parseResponse(altChunk).filter((event) => event.type === "inference.thinking.delta")).toHaveLength(1);

    const emptyReasoningChunk = JSON.stringify({
      id: "chatcmpl-4",
      object: "chat.completion.chunk",
      choices: [{ index: 0, delta: { reasoning_content: "", thinking: "fallback thought" }, finish_reason: null }],
    });
    expect(normalizeCompatSse(emptyReasoningChunk)).toContain('"reasoning_content":"fallback thought"');
  });

  test("falls back to extracting reasoning_content when an underlying adapter ignores it", () => {
    const minimal: ProviderAdapter = {
      buildRequest: () => ({ url: "https://api.moonshot.ai/v1/chat/completions", headers: {}, body: "{}" }),
      parseResponse: () => [],
      parseJSONResponse: () => [],
    };
    const events = openaiCompatibleAdapter(minimal, "https://api.moonshot.ai/v1").parseResponse(
      JSON.stringify({ choices: [{ index: 0, delta: { reasoning_content: "kimi thought" } }] }),
    );
    expect(events).toHaveLength(1);
    expect(events[0]?.type).toBe("inference.thinking.delta");
  });
});

describe("OpenAI-compatible request normalization and gateway headers", () => {
  test("strips unset max_tokens while preserving explicit maxTokens", async () => {
    const registry = await loadAdapterRegistry([]);
    const modelId = "accounts/fireworks/models/llama4-maverick-instruct-basic";
    const base = registry.resolve({ sourceId: "main", provider: "openai-compatible", model: modelId });
    const wrapped = openaiCompatibleAdapter(base, "https://api.fireworks.ai/inference/v1");

    const withoutCap = wrapped.buildRequest(SAMPLE_TURNS, modelId, { systemPrompt: "Be helpful.", tools: [] });
    const bodyWithoutCap = JsonObject.assert(JSON.parse(withoutCap.body));
    expect("max_tokens" in bodyWithoutCap).toBe(false);
    expect("max_completion_tokens" in bodyWithoutCap).toBe(false);
    expect("max_output_tokens" in bodyWithoutCap).toBe(false);

    const withCap = wrapped.buildRequest(SAMPLE_TURNS, modelId, { systemPrompt: "Be helpful.", tools: [], maxTokens: 8192 });
    const bodyWithCap = JsonObject.assert(JSON.parse(withCap.body));
    expect(bodyWithCap["max_tokens"]).toBe(8192);
  });

  test("adds OpenRouter X-Title header via customAdapter without adding it to other gateways", async () => {
    const registry = await loadAdapterRegistry([]);
    const openRouterModel = makeModel("openai-compatible", "https://openrouter.ai/api/v1", "z-ai/glm-4.6");
    const openRouterWrap = customAdapter(openRouterModel);
    if (!openRouterWrap) throw new Error("expected customAdapter for OpenRouter GLM");
    const base = registry.resolve({ sourceId: "main", provider: "openai-compatible", model: openRouterModel.model });
    const req = openRouterWrap(base).buildRequest(SAMPLE_TURNS, openRouterModel.model, { systemPrompt: "Be helpful.", tools: [] });
    expect(req.headers["X-Title"]).toBe("Corbits Builder");

    const directReq = openaiCompatibleAdapter(base, "https://openrouter.ai/api/v1").buildRequest(SAMPLE_TURNS, openRouterModel.model, {
      systemPrompt: "Be helpful.",
      tools: [],
    });
    expect(directReq.headers["X-Title"]).toBe("Corbits Builder");

    const fireworksReq = openaiCompatibleAdapter(base, "https://api.fireworks.ai/inference/v1").buildRequest(
      SAMPLE_TURNS,
      "accounts/fireworks/models/deepseek-v3",
      { systemPrompt: "Be helpful.", tools: [] },
    );
    expect(fireworksReq.headers["X-Title"]).toBeUndefined();

    expect(gatewayHeaders("https://openrouter.ai/api/v1/chat/completions")).toEqual({ "X-Title": "Corbits Builder" });
    expect(gatewayHeaders("https://router.huggingface.co/v1/chat/completions")).toEqual({});
    expect(gatewayHeaders("not-a-url")).toEqual({});
  });
});

describe("model web capabilities and searchTools fallback", () => {
  test("native models default to webSearch and webFetch true with empty searchTools", () => {
    for (const [, model] of NATIVE_CASES) {
      expect(modelWebCapabilities(model)).toEqual({ webSearch: true, webFetch: true });
      expect(searchTools(model)).toEqual([]);
    }
  });

  test("non-native models default to webSearch and webFetch false and auto-enable Exa fallback", () => {
    const qwen = makeModel("openai-compatible", "https://api.studio.nebius.com/v1", "Qwen/Qwen3-235B-A22B");
    const deepseek = makeModel("openai-compatible", "https://api.deepseek.com/v1", "deepseek-reasoner");
    const openRouter = makeModel("openai-compatible", "https://openrouter.ai/api/v1", "anthropic/claude-sonnet-4");

    for (const model of [qwen, deepseek, openRouter]) {
      expect(modelWebCapabilities(model)).toEqual({ webSearch: false, webFetch: false });
      expect(searchTools(model).map((tool) => tool.name)).toEqual(["search", "fetch"]);
    }
  });

  test("explicit model capabilities toggle Exa fallback per capability and fallbackEnabled disables it", () => {
    const nativeOpenAI = makeModel("openai-responses", "https://api.openai.com/v1", "gpt-6.2-sol");
    const searchOff: Model = { ...nativeOpenAI, capabilities: { webSearch: false } };
    expect(hasNativeSearch(searchOff)).toBe(false);
    expect(modelWebCapabilities(searchOff)).toEqual({ webSearch: false, webFetch: true });
    expect(searchTools(searchOff).map((tool) => tool.name)).toEqual(["search"]);
    expect(searchTools(searchOff, { fallbackEnabled: false })).toEqual([]);

    const fetchOff: Model = { ...nativeOpenAI, capabilities: { webFetch: false } };
    expect(hasNativeSearch(fetchOff)).toBe(true);
    expect(modelWebCapabilities(fetchOff)).toEqual({ webSearch: true, webFetch: false });
    expect(searchTools(fetchOff).map((tool) => tool.name)).toEqual(["fetch"]);

    const qwenWithNativeWeb: Model = {
      ...makeModel("openai-compatible", "https://api.studio.nebius.com/v1", "Qwen/Qwen3-235B-A22B"),
      capabilities: { webSearch: true, webFetch: true },
    };
    expect(modelWebCapabilities(qwenWithNativeWeb)).toEqual({ webSearch: true, webFetch: true });
    expect(searchTools(qwenWithNativeWeb)).toEqual([]);

    const qwen = makeModel("openai-compatible", "https://api.studio.nebius.com/v1", "Qwen/Qwen3-235B-A22B");
    expect(searchTools(qwen, { fallbackEnabled: false })).toEqual([]);
  });
});

describe("native Responses adapter guards", () => {
  test("openaiAdapter respects webSearch capability and avoids duplicate web_search tools", () => {
    const base: ProviderAdapter = {
      buildRequest: () => ({
        url: "https://api.openai.com/v1/responses",
        headers: {},
        body: JSON.stringify({ input: [], tools: [{ type: "web_search" }] }),
      }),
      parseResponse: () => [],
      parseJSONResponse: () => [],
    };
    const deduped = JsonObject.assert(
      JSON.parse(openaiAdapter(base, new Map(), false, true).buildRequest(SAMPLE_TURNS, "gpt-6.2-sol", { systemPrompt: "", tools: [] }).body),
    );
    expect(deduped["tools"]).toEqual([{ type: "web_search" }]);

    const noWebBase: ProviderAdapter = {
      buildRequest: () => ({
        url: "https://api.openai.com/v1/responses",
        headers: {},
        body: JSON.stringify({ input: [] }),
      }),
      parseResponse: () => [],
      parseJSONResponse: () => [],
    };
    const searchOffModel: Model = {
      ...makeModel("openai-responses", "https://api.openai.com/v1", "gpt-6.2-sol"),
      capabilities: { webSearch: false },
    };
    const wrap = nativeAdapter(searchOffModel, new Map());
    if (!wrap) throw new Error("expected nativeAdapter for OpenAI Responses");
    const built = JsonObject.assert(
      JSON.parse(wrap(noWebBase).buildRequest(SAMPLE_TURNS, searchOffModel.model, { systemPrompt: "", tools: [] }).body),
    );
    expect(built["tools"]).toBeUndefined();
  });

  test("xaiAdapter preserves base events for non-url_citation annotations", () => {
    const seenPayloads: string[] = [];
    const base: ProviderAdapter = {
      buildRequest: () => ({ url: "https://api.x.ai/v1/responses", headers: {}, body: JSON.stringify({ input: [] }) }),
      parseResponse: (sseData) => {
        seenPayloads.push(sseData);
        return [{ type: "inference.text.delta", seq: 0, data: { token: "base", partial: { text: "base" }, index: 0 } }];
      },
      parseJSONResponse: () => [],
    };
    const wrapped = xaiAdapter(base, new Map());

    const fileOnly = JSON.stringify({
      type: "response.content_part.done",
      part: { type: "output_text", text: "hello", annotations: [{ type: "file_citation", file_id: "f1" }] },
    });
    expect(wrapped.parseResponse(fileOnly).map((e) => e.type)).toEqual(["inference.text.delta"]);

    const mixed = JSON.stringify({
      type: "response.content_part.done",
      part: {
        type: "output_text",
        text: "hello",
        annotations: [
          { type: "file_citation", file_id: "f1" },
          { type: "url_citation", url: "https://example.com" },
        ],
      },
    });
    expect(wrapped.parseResponse(mixed).map((e) => e.type)).toEqual(["inference.text.delta", "inference.citation"]);
    expect(seenPayloads.at(-1)).toContain("file_citation");
    expect(seenPayloads.at(-1)).not.toContain("url_citation");
  });
});
