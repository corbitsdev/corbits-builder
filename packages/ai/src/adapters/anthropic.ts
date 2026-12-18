import { createInferenceAnthropic } from "@corbits-experimental/core-adapter-inference-anthropic";
import type { Fetch, OnDelta } from "@corbits-experimental/core-adapter-kit";
import {
  readAll,
  type BytesReader,
  type ContentBlock,
  type Inference,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import { DEFAULT_MAX_OUTPUT_TOKENS } from "../catalog.ts";
import type { Model, ModelCapabilities } from "../models.ts";
import { isGoogleThinking } from "./google-genai.ts";

export type AnthropicInferenceOptions = {
  fetch?: Fetch;
  onDelta?: OnDelta;
  capabilities?: Required<ModelCapabilities>;
};

// The 2025 hosted tool versions: later ones emit server code execution blocks.
const WEB_SEARCH_TOOL = {
  type: "web_search_20250305",
  name: "web_search",
} as const;
const WEB_FETCH_TOOL = {
  type: "web_fetch_20250910",
  name: "web_fetch",
} as const;

// Compaction edits history, which would otherwise make the API reject replayed thinking.
const BINDING_BETA = "thinking-binding-controls-2026-08-01";
const BLOCK_BINDING = { prefix_mismatch_behavior: "drop_block" };

const RequestBody = type({
  "tools?": "unknown[]",
  "thinking?": { type: "string" },
});

/** A custom provider may speak Anthropic's API without running its tools, so only Anthropic's host counts. */
export const anthropicApi = (model: Model): boolean =>
  model.provider === "anthropic" &&
  URL.canParse(model.baseURL) &&
  new URL(model.baseURL).hostname === "api.anthropic.com";

function resolveKey(model: Model): string {
  return typeof model.key === "function" ? model.key() : model.key;
}

function hasToolNamed(tools: readonly unknown[], name: string): boolean {
  return tools.some(
    (entry) =>
      typeof entry === "object" &&
      entry !== null &&
      (entry as Record<string, unknown>)["name"] === name,
  );
}

/** Adds the thinking binding beta to a request's headers, keeping any beta already set. */
function withBindingBeta(
  init: ConstructorParameters<typeof Headers>[0],
): Headers {
  const headers = new Headers(init);
  const betas = headers.get("anthropic-beta")?.split(/\s*,\s*/u);
  if (!betas?.includes(BINDING_BETA))
    headers.append("anthropic-beta", BINDING_BETA);
  return headers;
}

function withAnthropicFeatures(
  baseFetch: Fetch,
  capabilities: Required<ModelCapabilities>,
  native: boolean,
): Fetch {
  if (!native && !capabilities.webSearch && !capabilities.webFetch)
    return baseFetch;
  return (input, init) => {
    if (typeof init?.body !== "string") return baseFetch(input, init);
    let parsed: unknown;
    try {
      parsed = JSON.parse(init.body);
    } catch {
      return baseFetch(input, init);
    }
    if (!RequestBody.allows(parsed)) return baseFetch(input, init);
    const initialTools = parsed.tools ?? [];
    const tools = [...initialTools];
    if (capabilities.webSearch && !hasToolNamed(tools, WEB_SEARCH_TOOL.name))
      tools.push(WEB_SEARCH_TOOL);
    if (capabilities.webFetch && !hasToolNamed(tools, WEB_FETCH_TOOL.name))
      tools.push(WEB_FETCH_TOOL);
    const toolsChanged = tools.length !== initialTools.length;
    const adaptiveThinking =
      native && parsed.thinking?.type === "adaptive"
        ? parsed.thinking
        : undefined;
    if (!toolsChanged && !adaptiveThinking) return baseFetch(input, init);
    const body = {
      ...parsed,
      ...(toolsChanged ? { tools } : {}),
      ...(adaptiveThinking
        ? { thinking: { ...adaptiveThinking, block_binding: BLOCK_BINDING } }
        : {}),
    };
    return baseFetch(input, {
      ...init,
      ...(adaptiveThinking ? { headers: withBindingBeta(init.headers) } : {}),
      body: JSON.stringify(body),
    });
  };
}

async function normalizeTextDocument(
  block: Extract<ContentBlock, { type: "document" }>,
  bytes: BytesReader,
  signal?: AbortSignal,
): Promise<ContentBlock> {
  if (!block.source.mediaType.toLowerCase().startsWith("text/")) return block;
  if (block.source.kind !== "blob") return block;
  const stream = await bytes.open(block.source, undefined, signal);
  const raw = await readAll(stream);
  const decoded = new TextDecoder().decode(raw);
  const header = [block.title, block.context]
    .filter(
      (part): part is string => typeof part === "string" && part.trim() !== "",
    )
    .join("\n");
  const text = header !== "" ? `${header}\n\n${decoded}` : decoded;
  return { type: "text", text };
}

/**
 * Normalizes text/* document blocks into plain text blocks for Anthropic Messages and strips
 * stored citation blocks, unsigned thinking, Google-only parts, empty text, and the assistant turns
 * this empties from replay history.
 */
export async function normalizeAnthropicTurns(
  turns: readonly Turn[],
  bytes: BytesReader,
  signal?: AbortSignal,
): Promise<Turn[]> {
  const normalized = await Promise.all(
    turns.map(async (turn): Promise<Turn> => {
      const content: ContentBlock[] = [];
      for (const block of turn.content) {
        if (block.type === "citation") continue;
        if (block.type === "thinking" && !block.signature) continue;
        if (isGoogleThinking(block, turn.model)) continue;
        // Gemini can sign an empty text part, and Anthropic rejects empty text.
        if (block.type === "text" && block.text === "") continue;
        if (block.type === "document") {
          content.push(await normalizeTextDocument(block, bytes, signal));
          continue;
        }
        if (block.type === "tool_result") {
          const inner = await Promise.all(
            block.content.map(async (part) => {
              if (part.type !== "document") return part;
              const normalized = await normalizeTextDocument(
                part,
                bytes,
                signal,
              );
              return normalized.type === "text" ||
                normalized.type === "document"
                ? normalized
                : part;
            }),
          );
          content.push({ ...block, content: inner });
          continue;
        }
        content.push(block);
      }
      return { ...turn, content };
    }),
  );
  return normalized.filter(
    (turn) => turn.role !== "assistant" || turn.content.length > 0,
  );
}

/**
 * Creates a Core Inference adapter backed by `@corbits-experimental/core-adapter-inference-anthropic`,
 * adding dynamic key reading, Builder's default maxTokens, text-document normalization, and hosted web tools.
 */
export function createAnthropicInference(
  model: Model,
  options: AnthropicInferenceOptions = {},
): Inference {
  const native = anthropicApi(model);
  const capabilities: Required<ModelCapabilities> = options.capabilities ?? {
    webSearch: model.capabilities?.webSearch ?? native,
    webFetch: model.capabilities?.webFetch ?? native,
  };
  const baseFetch =
    options.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const wrappedFetch = withAnthropicFeatures(baseFetch, capabilities, native);

  return {
    async complete(input, context, signal) {
      const turns = await normalizeAnthropicTurns(
        input.turns,
        context.bytes,
        signal,
      );
      const maxTokens =
        input.options?.maxTokens ??
        model.maxTokens ??
        DEFAULT_MAX_OUTPUT_TOKENS;
      const adapter = createInferenceAnthropic({
        apiKey: resolveKey(model),
        baseUrl: model.baseURL,
        defaultModel: model.model,
        fetch: wrappedFetch,
        ...(options.onDelta ? { onDelta: options.onDelta } : {}),
      });
      return adapter.complete(
        {
          ...input,
          turns,
          options: { ...input.options, maxTokens },
        },
        context,
        signal,
      );
    },
  };
}
