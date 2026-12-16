import { createHash } from "node:crypto";
import {
  CODEX_ORIGINATOR,
  CODEX_PROVIDER,
  withCodexContentTypeRepair,
} from "@corbits/codex-provider";
import {
  asObject,
  asString,
  blockMarker,
  Fault,
  malformed,
  parseArguments,
  providerCall,
  providerFailure,
  toolNameCodec,
  type Fetch,
  type InferenceDelta,
  type MediaData,
  type OnDelta,
  type ProviderStream,
} from "@corbits-experimental/core-adapter-kit";
import type {
  ContentBlock,
  Inference,
  PortInput,
  PortOutput,
  StopReason,
  TokenUsage,
  Turn,
} from "@corbits-experimental/core-protocol";
import type { Model, ModelCapabilities } from "../models.ts";
import { gatewayHeaders } from "./openai.ts";

type Json = Record<string, unknown>;
type Input = PortInput<"inference", "complete">;
type Output = PortOutput<"inference", "complete">;
type CitationBlock = Extract<ContentBlock, { type: "citation" }>;

export type ResponsesInferenceOptions = {
  fetch?: Fetch;
  onDelta?: OnDelta;
  capabilities?: Required<ModelCapabilities>;
};

const toolNames = toolNameCodec(64);
const XAI_PROVIDER = "xai";
const CHATGPT_RESPONSES_BETA = "responses=experimental";

/** A custom provider may speak the Responses API without running OpenAI's tools, so only these hosts count. */
export function openaiApi(model: Model): boolean {
  const host = URL.canParse(model.baseURL)
    ? new URL(model.baseURL).hostname
    : "";
  return (
    model.provider === CODEX_PROVIDER ||
    (model.provider === "openai-responses" && host === "api.openai.com")
  );
}

/** A custom provider may speak the Responses API without running xAI's tools, so only xAI's hosts count. */
export function xaiApi(model: Model): boolean {
  if (model.provider === XAI_PROVIDER) return true;
  if (
    model.provider !== "openai-responses" &&
    model.provider !== "openai-compatible-responses"
  )
    return false;
  if (!URL.canParse(model.baseURL)) return false;
  const host = new URL(model.baseURL).hostname;
  return host === "api.x.ai" || host.endsWith(".x.ai");
}

function resolveKey(model: Model): string {
  return typeof model.key === "function" ? model.key() : model.key;
}

function responsesUrl(model: Model): string {
  const base = model.baseURL.replace(/\/+$/u, "");
  if (base.endsWith("/responses")) return base;
  if (model.provider === CODEX_PROVIDER) {
    return base.endsWith("/codex")
      ? `${base}/responses`
      : `${base}/codex/responses`;
  }
  return `${base}/responses`;
}

function toInputMedia(
  block: Extract<ContentBlock, { type: "image" | "document" }>,
  media: MediaData,
): Json {
  const { source } = block;
  if (block.type === "image") {
    if (source.kind === "blob") {
      return {
        type: "input_image",
        image_url: `data:${source.mediaType};base64,${media.get(source.blob) ?? ""}`,
      };
    }
    if (source.kind === "url")
      return { type: "input_image", image_url: source.url };
    return { type: "input_image", file_id: source.reference };
  }
  if (source.kind === "file-reference")
    return { type: "input_file", file_id: source.reference };
  if (source.kind === "blob") {
    return {
      type: "input_file",
      filename: block.title ?? "document",
      file_data: `data:${source.mediaType};base64,${media.get(source.blob) ?? ""}`,
    };
  }
  return { type: "input_text", text: blockMarker(block) };
}

function toToolOutput(
  block: Extract<ContentBlock, { type: "tool_result" }>,
  media: MediaData,
): Json {
  const hasMedia = block.content.some(
    (part) => part.type === "image" || part.type === "document",
  );
  if (!hasMedia) {
    const text = block.content
      .map((part) => (part.type === "text" ? part.text : blockMarker(part)))
      .join("\n");
    const output = block.isError === true ? `<error>\n${text}\n</error>` : text;
    return { type: "function_call_output", call_id: block.callId, output };
  }
  const parts = block.content.map((part) => {
    if (part.type === "text") return { type: "input_text", text: part.text };
    if (part.type === "image" || part.type === "document")
      return toInputMedia(part, media);
    return { type: "input_text", text: blockMarker(part) };
  });
  return { type: "function_call_output", call_id: block.callId, output: parts };
}

function turnToItems(turn: Turn, media: MediaData): Json[] {
  if (turn.role === "system") return [];
  if (turn.role === "user") {
    const items: Json[] = [];
    const parts: Json[] = [];
    for (const block of turn.content) {
      if (block.type === "tool_result") {
        items.push(toToolOutput(block, media));
      } else if (block.type === "text") {
        parts.push({ type: "input_text", text: block.text });
      } else if (block.type === "image" || block.type === "document") {
        parts.push(toInputMedia(block, media));
      } else if (block.type !== "citation") {
        parts.push({ type: "input_text", text: blockMarker(block) });
      }
    }
    if (parts.length > 0) items.push({ role: "user", content: parts });
    return items;
  }
  const items: Json[] = [];
  const textParts: Json[] = [];
  for (const block of turn.content) {
    if (block.type === "text") {
      textParts.push({ type: "output_text", text: block.text });
    } else if (block.type === "tool_call") {
      items.push({
        type: "function_call",
        call_id: block.id,
        name: toolNames.encode(block.name),
        arguments: JSON.stringify(block.arguments),
      });
    }
  }
  if (textParts.length > 0)
    items.unshift({ role: "assistant", content: textParts });
  return items;
}

function hasToolType(tools: readonly Json[], toolType: string): boolean {
  return tools.some((entry) => entry["type"] === toolType);
}

/**
 * Derives a deterministic UUID cache key from provider, model, and the first conversation turn so
 * OpenAI Responses and ChatGPT route multi-turn loops to the same prompt cache shard.
 */
function derivePromptCacheKey(
  provider: string,
  modelId: string,
  turns: readonly Turn[],
): string | undefined {
  const anchor = turns.find((turn) => turn.role !== "system") ?? turns[0];
  if (anchor === undefined) return undefined;
  const hex = createHash("sha256")
    .update(JSON.stringify([provider, modelId, anchor]))
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

/** Builds an OpenAI Responses / ChatGPT / xAI request payload from a Core inference input. */
export function buildResponsesBody(
  input: Input,
  modelId: string,
  media: MediaData,
  config: {
    webSearch: boolean;
    codex: boolean;
    openai?: boolean;
    promptCacheKey?: string;
    defaultMaxTokens?: number;
  },
): Json {
  const options = input.options ?? {};
  const isOpenai = config.openai ?? config.codex;
  const systemText =
    options.systemPrompt ??
    input.turns
      .filter((turn) => turn.role === "system")
      .flatMap((turn) => turn.content)
      .map((block) => (block.type === "text" ? block.text : blockMarker(block)))
      .join("\n\n");
  const items = input.turns.flatMap((turn) => turnToItems(turn, media));
  const tools: Json[] = input.tools.map((tool) => ({
    type: "function",
    name: toolNames.encode(tool.name),
    description: tool.description,
    parameters: tool.inputSchema,
    ...(isOpenai ? { strict: false } : {}),
  }));
  if (config.webSearch && !hasToolType(tools, "web_search")) {
    tools.push({ type: "web_search" });
  }
  const maxTokens = options.maxTokens ?? config.defaultMaxTokens;
  const effort = options.effort === "max" ? "high" : options.effort;
  return {
    model: modelId,
    input: items,
    stream: true,
    ...(systemText !== "" || config.codex ? { instructions: systemText } : {}),
    ...(config.codex ? { store: false } : {}),
    ...(isOpenai ? { parallel_tool_calls: true } : {}),
    ...(isOpenai && config.promptCacheKey !== undefined
      ? { prompt_cache_key: config.promptCacheKey }
      : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(!config.codex && maxTokens !== undefined
      ? { max_output_tokens: maxTokens }
      : {}),
    ...(options.temperature !== undefined
      ? { temperature: options.temperature }
      : {}),
    ...(effort !== undefined ? { reasoning: { effort } } : {}),
  };
}

interface CallSlot {
  id: string;
  name: string;
  json: string;
}

const count = (value: unknown): number =>
  typeof value === "number" ? value : 0;

function validSpan(
  start: unknown,
  end: unknown,
  length: number,
): { start: number; end: number } | undefined {
  if (typeof start !== "number" || typeof end !== "number") return undefined;
  if (
    !Number.isInteger(start) ||
    !Number.isInteger(end) ||
    start < 0 ||
    end <= start ||
    end > length
  )
    return undefined;
  return { start, end };
}

function extractUrlCitations(part: Json): CitationBlock[] {
  const text = asString(part["text"]);
  const annotations = Array.isArray(part["annotations"])
    ? part["annotations"]
    : [];
  const citations: CitationBlock[] = [];
  for (const raw of annotations) {
    const ann = asObject(raw);
    if (ann["type"] !== "url_citation") continue;
    const url = asString(ann["url"]);
    if (url === "") continue;
    const title = typeof ann["title"] === "string" ? ann["title"] : undefined;
    const span = validSpan(ann["start_index"], ann["end_index"], text.length);
    const source = title === undefined ? { uri: url } : { uri: url, title };
    citations.push(
      span
        ? {
            type: "citation",
            citedText: text.slice(span.start, span.end),
            source,
            textOffset: span,
          }
        : { type: "citation", citedText: title ?? url, source },
    );
  }
  return citations;
}

class ResponsesStream implements ProviderStream {
  private finished = false;
  private stopReason: StopReason = "end";
  private text = "";
  private thinking = "";
  private refusal = "";
  private readonly citations: CitationBlock[] = [];
  private readonly calls = new Map<string, CallSlot>();
  private readonly callOrder: string[] = [];
  private usage: TokenUsage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    thinking: 0,
  };
  private model: string;
  private readonly provider: string;
  private readonly emit: (delta: InferenceDelta) => void;

  constructor(
    provider: string,
    model: string,
    emit: (delta: InferenceDelta) => void,
  ) {
    this.provider = provider;
    this.model = model;
    this.emit = emit;
  }

  push(data: string): boolean {
    if (data === "[DONE]") return false;
    let event: Json;
    try {
      event = asObject(JSON.parse(data));
    } catch {
      throw malformed(this.provider, "malformed JSON in a response event");
    }
    const kind = asString(event["type"]);
    switch (kind) {
      case "response.output_text.delta": {
        const delta = asString(event["delta"]);
        if (delta !== "") {
          this.text += delta;
          this.emit({ type: "text", text: delta });
        }
        break;
      }
      case "response.reasoning_summary_text.delta":
      case "response.reasoning_text.delta": {
        const delta = asString(event["delta"]);
        if (delta !== "") {
          this.thinking += delta;
          this.emit({ type: "thinking", thinking: delta });
        }
        break;
      }
      case "response.refusal.delta": {
        const delta = asString(event["delta"]);
        if (delta !== "") this.refusal += delta;
        break;
      }
      case "response.output_item.added": {
        this.handleOutputItemAdded(event);
        break;
      }
      case "response.function_call_arguments.delta": {
        const key = asString(event["item_id"]) || asString(event["call_id"]);
        const slot =
          this.calls.get(key) ??
          (this.callOrder.length > 0
            ? this.calls.get(this.callOrder.at(-1) ?? "")
            : undefined);
        const delta = asString(event["delta"]);
        if (slot && delta !== "") {
          slot.json += delta;
          this.emit({
            type: "tool_call",
            id: slot.id,
            name: slot.name,
            argumentsJson: delta,
          });
        }
        break;
      }
      case "response.function_call_arguments.done": {
        const key = asString(event["item_id"]) || asString(event["call_id"]);
        const slot = this.calls.get(key);
        const args = asString(event["arguments"]);
        if (slot && slot.json === "" && args !== "") {
          slot.json = args;
          this.emit({
            type: "tool_call",
            id: slot.id,
            name: slot.name,
            argumentsJson: args,
          });
        }
        break;
      }
      case "response.content_part.done": {
        const part = asObject(event["part"]);
        if (part["type"] === "output_text") {
          this.citations.push(...extractUrlCitations(part));
        }
        break;
      }
      case "response.completed":
      case "response.incomplete": {
        this.handleCompleted(kind, event);
        return false;
      }
      case "response.failed": {
        const response = asObject(event["response"]);
        throw new Fault(
          providerFailure(
            this.provider,
            undefined,
            asObject(response["error"]),
          ),
        );
      }
      case "error": {
        const error = asObject(event["error"]);
        throw new Fault(
          providerFailure(
            this.provider,
            undefined,
            Object.keys(error).length > 0 ? error : event,
          ),
        );
      }
      default:
        break;
    }
    return true;
  }

  private handleOutputItemAdded(event: Json): void {
    const item = asObject(event["item"]);
    if (item["type"] !== "function_call") return;
    const itemId = asString(item["id"]) || asString(item["call_id"]);
    const callId =
      asString(item["call_id"]) || itemId || `call_${crypto.randomUUID()}`;
    const name = toolNames.decode(asString(item["name"]));
    const key = itemId || callId;
    if (this.calls.has(key)) return;
    this.calls.set(key, {
      id: callId,
      name,
      json: asString(item["arguments"]),
    });
    this.callOrder.push(key);
    this.emit({ type: "tool_call", id: callId, name, argumentsJson: "" });
  }

  private handleCompleted(kind: string, event: Json): void {
    const response = asObject(event["response"]);
    this.model = asString(response["model"]) || this.model;
    this.readUsage(asObject(response["usage"]));
    this.finished = true;
    if (this.refusal !== "") {
      this.stopReason = "refusal";
    } else if (this.callOrder.length > 0) {
      this.stopReason = "tool-use";
    } else if (kind === "response.incomplete") {
      const reason = asString(
        asObject(response["incomplete_details"])["reason"],
      );
      this.stopReason = reason === "max_output_tokens" ? "max-tokens" : "end";
    } else {
      this.stopReason = "end";
    }
  }

  output(): Output | undefined {
    if (!this.finished) return undefined;
    const content: ContentBlock[] = [];
    if (this.thinking !== "")
      content.push({ type: "thinking", thinking: this.thinking });
    if (this.text !== "") content.push({ type: "text", text: this.text });
    if (this.refusal !== "")
      content.push({ type: "refusal", reason: this.refusal });
    for (const citation of this.citations) content.push(citation);
    for (const key of this.callOrder) {
      const slot = this.calls.get(key);
      if (slot)
        content.push({
          type: "tool_call",
          id: slot.id,
          name: slot.name,
          arguments: parseArguments(slot.json),
        });
    }
    return {
      turn: {
        role: "assistant",
        content,
        model: this.model,
        at: new Date().toISOString(),
      },
      usage: this.usage,
      stopReason: this.stopReason,
    };
  }

  private readUsage(usage: Json): void {
    const inputDetails = asObject(usage["input_tokens_details"]);
    const outputDetails = asObject(usage["output_tokens_details"]);
    const cached = count(inputDetails["cached_tokens"]);
    this.usage = {
      input: Math.max(count(usage["input_tokens"]) - cached, 0),
      output: count(usage["output_tokens"]),
      cacheRead: cached,
      cacheWrite: 0,
      thinking: count(outputDetails["reasoning_tokens"]),
    };
  }
}

function unauthorizedMessage(isCodex: boolean, isXai: boolean): string {
  if (isCodex)
    return "Your ChatGPT Codex session was rejected or expired. Reconnect it in Settings.";
  if (isXai)
    return "Your xAI API key was rejected or expired. Update it in Settings.";
  return "Your OpenAI API key was rejected or expired. Update it in Settings.";
}

/**
 * Creates a Core Inference adapter for the OpenAI Responses API, ChatGPT Responses backend, and xAI
 * Responses API using `providerCall` from `@corbits-experimental/core-adapter-kit`.
 * Corbits Core v0.47.0 ships Anthropic and OpenAI Chat Completions adapters only; delete this file
 * once Core provides a native Responses adapter upstream.
 */
export function createResponsesInference(
  model: Model,
  options: ResponsesInferenceOptions = {},
): Inference {
  const isChatGpt = model.provider === CODEX_PROVIDER;
  const isOpenai = openaiApi(model);
  const isXai = xaiApi(model);
  const native = isOpenai || isXai;
  const webSearch =
    options.capabilities?.webSearch ?? model.capabilities?.webSearch ?? native;
  const providerLabel = isChatGpt
    ? "codex"
    : isXai
      ? "xai"
      : "openai-responses";
  const url = responsesUrl(model);
  const baseFetch =
    options.fetch ?? ((target, init) => globalThis.fetch(target, init));
  const repairedChatGpt = withCodexContentTypeRepair((target, init) =>
    baseFetch(
      typeof target === "string"
        ? target
        : target instanceof URL
          ? target.toString()
          : target.url,
      init,
    ),
  );
  const fetchFn: Fetch = isChatGpt
    ? (target, init) => repairedChatGpt(target, init)
    : baseFetch;

  return {
    async complete(input, context, signal) {
      const apiKey = resolveKey(model);
      const accountId =
        model.quirks?.["chatgptAccountId"] ?? model.quirks?.["accountId"];
      const originator = model.quirks?.["originator"];
      const resolvedModel = input.source.model ?? model.model;
      const promptCacheKey = isOpenai
        ? derivePromptCacheKey(providerLabel, resolvedModel, input.turns)
        : undefined;
      const headers: Record<string, string> = {
        ...gatewayHeaders(url),
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
        ...(isChatGpt ? { "openai-beta": CHATGPT_RESPONSES_BETA } : {}),
        ...(isChatGpt && accountId ? { "chatgpt-account-id": accountId } : {}),
        ...(isChatGpt
          ? {
              originator:
                originator !== undefined && originator !== ""
                  ? originator
                  : CODEX_ORIGINATOR,
            }
          : {}),
        ...(isChatGpt && promptCacheKey !== undefined
          ? { session_id: promptCacheKey }
          : {}),
      };
      const call = providerCall({
        provider: providerLabel,
        url,
        headers,
        secrets: [apiKey],
        defaultModel: model.model,
        fetch: fetchFn,
        body: (req, modelId, media) =>
          buildResponsesBody(req, modelId, media, {
            webSearch,
            codex: isChatGpt,
            openai: isOpenai,
            ...(promptCacheKey !== undefined ? { promptCacheKey } : {}),
            ...(model.maxTokens !== undefined
              ? { defaultMaxTokens: model.maxTokens }
              : {}),
          }),
        stream: (modelId, delta) =>
          new ResponsesStream(providerLabel, modelId, delta),
        onDelta: options.onDelta,
      });
      const result = await call(input, context, signal);
      if (!result.ok && result.error.code === "unauthorized") {
        return {
          ok: false,
          error: {
            ...result.error,
            message: unauthorizedMessage(isChatGpt, isXai),
          },
        };
      }
      return result;
    },
  };
}
