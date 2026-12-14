import { CODEX_PROVIDER } from "@corbits/codex-provider";
import { ProtocolMismatchError, type ProviderAdapter } from "@intx/inference";
import type { ImageBlock, InferenceEvent } from "@intx/types/runtime";
import { type } from "arktype";
import type { Model } from "../models.ts";

/** A custom provider may speak the Responses API without running its tools, as Ollama does, so only these addresses count. */
export function openaiApi(model: Model) {
  const host = URL.canParse(model.baseURL) ? new URL(model.baseURL).hostname : "";
  return model.provider === CODEX_PROVIDER || (model.provider === "openai-responses" && host === "api.openai.com");
}

const RequestBody = type({ "input?": "unknown[]", "tools?": "unknown[]" });
const CallOutput = type({ type: "'function_call_output'", call_id: "string", output: "string" });

const UrlCitation = type({ type: "'url_citation'", start_index: "number", end_index: "number", url: "string", "title?": "string" });
const CodexPartDone = type({
  type: "'response.content_part.done'",
  part: { type: "'output_text'", text: "string", "annotations?": type({ type: "string" }).array() },
});

// @corbits/openai-responses drops the url_citation annotations Interchange's own Responses adapter
// reads, so the Codex stream's citations are read here. They carry no block index: the harness
// appends them after the turn's text.
function codexCitations(sseData: string): InferenceEvent[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(sseData);
  } catch {
    return [];
  }
  const done = CodexPartDone(parsed);
  if (done instanceof type.errors) return [];
  return (done.part.annotations ?? []).flatMap((raw) => {
    if (raw.type !== "url_citation") return [];
    const annotation = UrlCitation(raw);
    if (annotation instanceof type.errors) throw new ProtocolMismatchError(`codex url_citation: ${annotation.summary}`, raw);
    const { start_index: start, end_index: end, url, title } = annotation;
    return [
      {
        type: "inference.citation" as const,
        seq: 0,
        data: {
          citation: {
            type: "citation" as const,
            citedText: done.part.text.slice(start, end),
            source: title === undefined ? { uri: url } : { uri: url, title },
            textOffset: { start, end },
          },
        },
      },
    ];
  });
}

function inputImage({ source }: ImageBlock) {
  if (source.kind === "base64") return { type: "input_image", image_url: `data:${source.mimeType};base64,${source.data}` };
  if (source.kind === "url") return { type: "input_image", image_url: source.url };
  return { type: "input_image", file_id: source.reference };
}

// The Responses API takes a function_call_output's output as text or as a list of input parts.
function withImages(item: unknown, shown: ReadonlyMap<string, readonly ImageBlock[]>): unknown {
  const output = CallOutput(item);
  if (output instanceof type.errors) return item;
  const images = shown.get(output.call_id);
  if (!images) return item;
  return { ...output, output: [{ type: "input_text", text: output.output }, ...images.map(inputImage)] };
}

/** `shown` holds the images each shell call showed, by call id. */
export function openaiAdapter(adapter: ProviderAdapter, shown: ReadonlyMap<string, readonly ImageBlock[]>, codex: boolean): ProviderAdapter {
  return {
    ...adapter,
    ...(codex ? { parseResponse: (sseData: string) => [...adapter.parseResponse(sseData), ...codexCitations(sseData)] } : {}),
    buildRequest(messages, model, options) {
      const request = adapter.buildRequest(messages, model, options);
      const body = RequestBody.assert(JSON.parse(request.body));
      const input = body.input?.map((item) => withImages(item, shown));
      return { ...request, body: JSON.stringify({ ...body, input, tools: [...(body.tools ?? []), { type: "web_search" }] }) };
    },
  };
}

const ChatRequestBody = type("Record<string, unknown>");
const JsonText = type("string.json.parse");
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

function mergeGatewayHeaders(url: string, headers: Record<string, string>): Record<string, string> {
  const extra = gatewayHeaders(url);
  const extraKeys = Object.keys(extra);
  if (extraKeys.length === 0) return headers;
  const existingLower = new Set(Object.keys(headers).map((key) => key.toLowerCase()));
  const next = { ...headers };
  let changed = false;
  for (const key of extraKeys) {
    if (existingLower.has(key.toLowerCase())) continue;
    const value = extra[key];
    if (value !== undefined) {
      next[key] = value;
      changed = true;
    }
  }
  return changed ? next : headers;
}

function nonEmptyString(value: string | null | undefined): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function fallbackReasoningText(delta: typeof ChunkDelta.infer): string | undefined {
  if (delta.reasoning_content !== undefined && delta.reasoning_content !== null) return undefined;
  if (delta.reasoning !== undefined && delta.reasoning !== null) return undefined;
  return nonEmptyString(delta.thinking) ?? nonEmptyString(delta.reasoning_text);
}

// Self-hosted and gateway OpenAI-compatible servers (vLLM, SGLang, Nebius, Fireworks, HF) emit
// `"role": null` or `"tool_calls": null` on streaming delta chunks, and some emit `thinking` or
// `reasoning_text` instead of `reasoning_content`. Normalize before handing to Interchange.
export function normalizeCompatSse(sseData: string): string {
  const parsed = JsonText(sseData);
  if (parsed instanceof type.errors) return sseData;
  const chunk = ChatChunk(parsed);
  if (chunk instanceof type.errors) return sseData;
  let changed = false;
  const choices = chunk.choices.map((choice) => {
    const delta = choice.delta;
    if (!delta) return choice;
    const stripRole = delta.role === null;
    const stripToolCalls = delta.tool_calls === null;
    const fallbackReasoning = fallbackReasoningText(delta);
    if (!stripRole && !stripToolCalls && fallbackReasoning === undefined) return choice;
    changed = true;
    const { role, tool_calls, ...rest } = delta;
    return {
      ...choice,
      delta: {
        ...rest,
        ...(role !== undefined && role !== null ? { role } : {}),
        ...(tool_calls !== undefined && tool_calls !== null ? { tool_calls } : {}),
        ...(fallbackReasoning !== undefined ? { reasoning_content: fallbackReasoning } : {}),
      },
    };
  });
  return changed ? JSON.stringify({ ...chunk, choices }) : sseData;
}

function extractReasoningDelta(sseData: string): InferenceEvent[] {
  const parsed = JsonText(sseData);
  if (parsed instanceof type.errors) return [];
  const chunk = ChatChunk(parsed);
  if (chunk instanceof type.errors) return [];
  const delta = chunk.choices[0]?.delta;
  if (!delta) return [];
  const token = nonEmptyString(delta.reasoning_content) ?? nonEmptyString(delta.reasoning);
  if (token === undefined) return [];
  return [
    {
      type: "inference.thinking.delta",
      seq: 0,
      data: {
        token,
        partial: { text: "" },
        index: 0,
      },
    },
  ];
}

/** Drops the vendor adapter's 4096 fallback cap when maxTokens is unset, adds gateway headers, and normalizes SSE deltas. */
export function openaiCompatibleAdapter(adapter: ProviderAdapter, baseURL?: string): ProviderAdapter {
  return {
    ...adapter,
    parseResponse(sseData) {
      const normalized = normalizeCompatSse(sseData);
      const events = adapter.parseResponse(normalized);
      if (events.some((event) => event.type === "inference.thinking.delta")) return events;
      const reasoningEvents = extractReasoningDelta(normalized);
      return reasoningEvents.length > 0 ? [...reasoningEvents, ...events] : events;
    },
    buildRequest(messages, model, options) {
      const request = adapter.buildRequest(messages, model, options);
      const headers = mergeGatewayHeaders(baseURL ?? request.url, request.headers);
      if (options.maxTokens !== undefined) {
        return headers === request.headers ? request : { ...request, headers };
      }
      const {
        max_tokens: _maxTokens,
        max_completion_tokens: _maxCompletionTokens,
        max_output_tokens: _maxOutputTokens,
        ...rest
      } = ChatRequestBody.assert(JSON.parse(request.body));
      return { ...request, headers, body: JSON.stringify(rest) };
    },
  };
}
