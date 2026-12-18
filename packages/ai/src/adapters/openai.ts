import { createInferenceOpenai } from "@corbits-experimental/core-adapter-inference-openai";
import type { Fetch, OnDelta } from "@corbits-experimental/core-adapter-kit";
import type { Inference, Turn } from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import {
  DEFAULT_FAMILY,
  resolveModelFamily,
  type ModelFamilyProfile,
} from "../families/index.ts";
import type { Model } from "../models.ts";

const ChunkDelta = type({
  "role?": "string | null",
  "tool_calls?": "unknown",
  "reasoning_content?": "string | null",
  "reasoning?": "string | null",
  "thinking?": "string | null",
  "reasoning_text?": "string | null",
});
const ChunkChoice = type({ "delta?": ChunkDelta });
const ChatChunk = type({ choices: ChunkChoice.array() });

const OPENROUTER_TITLE = "Corbits Builder";

/** Gateway-specific HTTP headers derived from the request endpoint URL. */
export function gatewayHeaders(url: string): Record<string, string> {
  if (!URL.canParse(url)) return {};
  const host = new URL(url).hostname.toLowerCase();
  if (host === "openrouter.ai" || host.endsWith(".openrouter.ai")) {
    return { "X-Title": OPENROUTER_TITLE };
  }
  return {};
}

function mergeGatewayHeaders(
  url: string,
  headers: ConstructorParameters<typeof Headers>[0],
): Record<string, string> {
  const existing = new Headers(headers);
  const extra = gatewayHeaders(url);
  for (const [key, value] of Object.entries(extra)) {
    if (!existing.has(key)) existing.set(key, value);
  }
  return Object.fromEntries(existing.entries());
}

function nonEmptyString(value: string | null | undefined): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function fallbackReasoningText(
  delta: typeof ChunkDelta.infer,
  profile: ModelFamilyProfile,
): string | undefined {
  if (nonEmptyString(delta.reasoning_content) !== undefined) return undefined;
  const preferred =
    profile.reasoningField === "thinking"
      ? nonEmptyString(delta.thinking)
      : profile.reasoningField === "reasoning"
        ? nonEmptyString(delta.reasoning)
        : undefined;
  if (preferred !== undefined) return preferred;
  const reasoning = nonEmptyString(delta.reasoning);
  if (reasoning !== undefined) {
    // Core's OpenAI adapter uses `reasoning_content ?? reasoning`, so empty/null `reasoning_content` hides `reasoning`.
    return delta.reasoning_content === "" || delta.reasoning_content === null
      ? reasoning
      : undefined;
  }
  return nonEmptyString(delta.thinking) ?? nonEmptyString(delta.reasoning_text);
}

/**
 * Normalizes OpenAI-compatible SSE payloads from third-party gateways and self-hosted servers
 * according to the model family profile (stripping null `role`/`tool_calls` and mapping reasoning
 * fields to `reasoning_content`).
 */
export function normalizeCompatSse(
  sseData: string,
  profile: ModelFamilyProfile = DEFAULT_FAMILY,
): string {
  if (profile.normalizeSseChunk === false) return sseData;
  let parsed: unknown;
  try {
    parsed = JSON.parse(sseData);
  } catch {
    return sseData;
  }
  if (!ChatChunk.allows(parsed)) return sseData;
  const chunk = parsed;
  const shouldStripNullToolCalls = profile.stripNullToolCalls ?? true;
  let changed = false;
  const choices = chunk.choices.map((choice) => {
    const delta = choice.delta;
    if (!delta) return choice;
    const stripRole = delta.role === null;
    const stripToolCalls =
      shouldStripNullToolCalls && delta.tool_calls === null;
    const fallbackReasoning = fallbackReasoningText(delta, profile);
    if (!stripRole && !stripToolCalls && fallbackReasoning === undefined)
      return choice;
    changed = true;
    const { role, tool_calls, ...rest } = delta;
    return {
      ...choice,
      delta: {
        ...rest,
        ...(role !== undefined && role !== null ? { role } : {}),
        ...(tool_calls !== undefined && (!stripToolCalls || tool_calls !== null)
          ? { tool_calls }
          : {}),
        ...(fallbackReasoning !== undefined
          ? { reasoning_content: fallbackReasoning }
          : {}),
      },
    };
  });
  return changed ? JSON.stringify({ ...chunk, choices }) : sseData;
}

function normalizeSseBody(
  body: ReadableStream<Uint8Array>,
  profile: ModelFamilyProfile,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  let buffer = "";
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        const out = lines
          .map((line) => {
            const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line;
            if (!trimmed.startsWith("data:")) return line;
            const payload = trimmed.slice("data:".length).trimStart();
            if (payload === "" || payload === "[DONE]") return line;
            return `data: ${normalizeCompatSse(payload, profile)}`;
          })
          .join("\n");
        if (out !== "" || lines.length > 0)
          controller.enqueue(encoder.encode(`${out}\n`));
      },
      flush(controller) {
        if (buffer !== "") {
          const trimmed = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
          if (trimmed.startsWith("data:")) {
            const payload = trimmed.slice("data:".length).trimStart();
            controller.enqueue(
              encoder.encode(
                payload === "" || payload === "[DONE]"
                  ? buffer
                  : `data: ${normalizeCompatSse(payload, profile)}`,
              ),
            );
          } else {
            controller.enqueue(encoder.encode(buffer));
          }
        }
      },
    }),
  );
}

function stripReplayCitations(turns: Turn[]): Turn[] {
  const hasCitations = turns.some((turn) =>
    turn.content.some((block) => block.type === "citation"),
  );
  if (!hasCitations) return turns;
  return turns.map((turn) => ({
    ...turn,
    content: turn.content.filter((block) => block.type !== "citation"),
  }));
}

export type OpenaiInferenceOptions = {
  fetch?: Fetch;
  onDelta?: OnDelta;
};

function resolveKey(model: Model): string {
  return typeof model.key === "function" ? model.key() : model.key;
}

/**
 * Creates a Core Inference adapter backed by `@corbits-experimental/core-adapter-inference-openai`,
 * adding dynamic key reading, gateway headers, and OpenAI-compatible SSE normalization.
 */
export function createOpenaiInference(
  model: Model,
  options: OpenaiInferenceOptions = {},
): Inference {
  const profile = resolveModelFamily(model.model);
  const baseFetch =
    options.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const compatFetch: Fetch = async (url, init) => {
    const headers = mergeGatewayHeaders(url, init?.headers);
    const response = await baseFetch(url, { ...init, headers });
    if (!response.ok || !response.body || profile.normalizeSseChunk === false)
      return response;
    return new Response(normalizeSseBody(response.body, profile), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };

  return {
    complete(input, context, signal) {
      const adapter = createInferenceOpenai({
        apiKey: resolveKey(model),
        baseUrl: model.baseURL,
        defaultModel: model.model,
        fetch: compatFetch,
        ...(options.onDelta ? { onDelta: options.onDelta } : {}),
      });
      const turns = profile.stripReplayCitations
        ? stripReplayCitations(input.turns)
        : input.turns;
      const nextOptions =
        input.options?.maxTokens !== undefined || model.maxTokens === undefined
          ? input.options
          : { ...input.options, maxTokens: model.maxTokens };
      return adapter.complete(
        nextOptions !== undefined
          ? { ...input, turns, options: nextOptions }
          : { ...input, turns },
        context,
        signal,
      );
    },
  };
}
