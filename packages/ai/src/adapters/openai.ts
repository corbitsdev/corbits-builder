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

export const ResponsesRequestBody = type({ "input?": "unknown[]", "tools?": "unknown[]" });
const ToolEntry = type({ "type?": "string" });
const CallOutput = type({ type: "'function_call_output'", call_id: "string", output: "string" });

export function hasToolType(tools: readonly unknown[], toolType: string): boolean {
  return tools.some((entry) => {
    const parsed = ToolEntry(entry);
    return !(parsed instanceof type.errors) && parsed.type === toolType;
  });
}

const UrlCitation = type({ type: "'url_citation'", start_index: "number", end_index: "number", url: "string", "title?": "string" });
export const ResponsesContentPartDone = type({
  type: "'response.content_part.done'",
  part: { type: "'output_text'", text: "string", "annotations?": type({ type: "string" }).array() },
});

export function urlCitationEvent(
  text: string,
  citation: { url: string; title?: string },
  span?: { start: number; end: number },
): InferenceEvent {
  const source = citation.title === undefined ? { uri: citation.url } : { uri: citation.url, title: citation.title };
  return {
    type: "inference.citation",
    seq: 0,
    data: {
      citation: span
        ? { type: "citation", citedText: text.slice(span.start, span.end), source, textOffset: span }
        : { type: "citation", citedText: citation.title ?? citation.url, source },
    },
  };
}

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
  const done = ResponsesContentPartDone(parsed);
  if (done instanceof type.errors) return [];
  return (done.part.annotations ?? []).flatMap((raw) => {
    if (raw.type !== "url_citation") return [];
    const annotation = UrlCitation(raw);
    if (annotation instanceof type.errors) throw new ProtocolMismatchError(`codex url_citation: ${annotation.summary}`, raw);
    const { start_index: start, end_index: end, url, title } = annotation;
    return [urlCitationEvent(done.part.text, title === undefined ? { url } : { url, title }, { start, end })];
  });
}

function inputImage({ source }: ImageBlock) {
  if (source.kind === "base64") return { type: "input_image", image_url: `data:${source.mimeType};base64,${source.data}` };
  if (source.kind === "url") return { type: "input_image", image_url: source.url };
  if (source.kind === "file-reference") return { type: "input_image", file_id: source.reference };
  source satisfies never;
  throw new Error("Responses adapter: unsupported image source kind");
}

// The Responses API takes a function_call_output's output as text or as a list of input parts.
export function withResponsesImages(item: unknown, shown: ReadonlyMap<string, readonly ImageBlock[]>): unknown {
  const output = CallOutput(item);
  if (output instanceof type.errors) return item;
  const images = shown.get(output.call_id);
  if (!images || images.length === 0) return item;
  return { ...output, output: [{ type: "input_text", text: output.output }, ...images.map(inputImage)] };
}

/** `shown` holds the images each shell call showed, by call id. */
export function openaiAdapter(
  adapter: ProviderAdapter,
  shown: ReadonlyMap<string, readonly ImageBlock[]>,
  codex: boolean,
  webSearch = true,
): ProviderAdapter {
  return {
    ...adapter,
    ...(codex ? { parseResponse: (sseData: string) => [...adapter.parseResponse(sseData), ...codexCitations(sseData)] } : {}),
    buildRequest(messages, model, options) {
      const request = adapter.buildRequest(messages, model, options);
      const body = ResponsesRequestBody.assert(JSON.parse(request.body));
      const input = body.input?.map((item) => withResponsesImages(item, shown));
      const tools = body.tools ?? [];
      const nextTools = webSearch && !hasToolType(tools, "web_search") ? [...tools, { type: "web_search" }] : tools;
      return {
        ...request,
        body: JSON.stringify({
          ...body,
          input,
          ...(nextTools.length > 0 || body.tools !== undefined ? { tools: nextTools } : {}),
        }),
      };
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
  if (nonEmptyString(delta.reasoning_content) !== undefined) return undefined;
  if (nonEmptyString(delta.reasoning) !== undefined) return undefined;
  return nonEmptyString(delta.thinking) ?? nonEmptyString(delta.reasoning_text);
}

type NormalizedCompatSse = {
  normalized: string;
  chunk?: typeof ChatChunk.infer;
};

// Self-hosted and gateway OpenAI-compatible servers (vLLM, SGLang, Nebius, Fireworks, HF) emit
// `"role": null` or `"tool_calls": null` on streaming delta chunks, and some emit `thinking` or
// `reasoning_text` instead of `reasoning_content`. Normalize before handing to Interchange.
function normalizeCompatChunk(sseData: string): NormalizedCompatSse {
  const parsed = JsonText(sseData);
  if (parsed instanceof type.errors) return { normalized: sseData };
  const chunk = ChatChunk(parsed);
  if (chunk instanceof type.errors) return { normalized: sseData };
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
  if (!changed) return { normalized: sseData, chunk };
  const nextChunk = { ...chunk, choices };
  return { normalized: JSON.stringify(nextChunk), chunk: nextChunk };
}

export function normalizeCompatSse(sseData: string): string {
  return normalizeCompatChunk(sseData).normalized;
}

function extractReasoningDelta(chunk: typeof ChatChunk.infer | undefined): InferenceEvent[] {
  const delta = chunk?.choices[0]?.delta;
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
      const { normalized, chunk } = normalizeCompatChunk(sseData);
      const events = adapter.parseResponse(normalized);
      if (events.some((event) => event.type === "inference.thinking.delta")) return events;
      const reasoningEvents = extractReasoningDelta(chunk);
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
