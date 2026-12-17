import { createHash } from "node:crypto";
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
import { type } from "arktype";
import { CHATGPT_ORIGINATOR, CHATGPT_PROVIDER } from "../catalog.ts";
import type { Model, ModelCapabilities } from "../models.ts";
import { gatewayHeaders } from "./openai.ts";

type Json = Record<string, unknown>;
type Input = PortInput<"inference", "complete">;
type Output = PortOutput<"inference", "complete">;
type CitationBlock = Extract<ContentBlock, { type: "citation" }>;
type CallSlot = {
  type: "call";
  id: string;
  name: string;
  json: string;
  cut: boolean;
};
type ReasoningIssuer = {
  provider: string;
  accountKey?: string | undefined;
  model: string;
};

export type ResponsesInferenceOptions = {
  fetch?: Fetch;
  onDelta?: OnDelta;
  capabilities?: Required<ModelCapabilities>;
};

const CHATGPT_RESPONSES_BETA = "responses=experimental";

const toolNames = toolNameCodec(64);
const XAI_PROVIDER = "xai";
const OPENAI_LABEL = "openai-responses";

// Failures another try cannot clear. Any other code is retried, since providers name their outages freely.
const FATAL_CODE =
  /^(?:invalid|unsupported|empty|image)_|_policy(?:_violation)?$|_spend_limit_exceeded$|^(?:context_length_exceeded|credit_balance_exhausted|data_residency_mismatch|insufficient_quota|model_not_found|usage_not_included)$/u;

// OpenAI often names the wait only in its message, as in "Please try again in 11.054s."
const RETRY_WORDING = /try again in (\d+(?:\.\d+)?) ?(ms|s)/iu;
// Core refuses a Failure that asks for a longer wait.
const LONGEST_RETRY_SECONDS = 86_400;

// OpenAI Responses and ChatGPT streams can leak internal PUA citation markers into `output_text`.
const OPENAI_CITATION_MARKER =
  /\uE200(?:cite|filecite|navlist)\uE202[^\uE200\uE201]*\uE201/gu;
const OPENAI_CITATION_TAIL =
  /\uE200(?:cite|filecite|navlist)\uE202[^\uE200\uE201]*$/u;

const ReasoningItem = type({
  "+": "delete",
  type: "'reasoning'",
  id: "string",
  encrypted_content: "string > 0",
  summary: type({
    "+": "delete",
    type: "'summary_text'",
    text: "string",
  }).array(),
});
// Only the provider, account and model that encrypted an item can read it back. The model is the one asked
// for, since a dated snapshot of it may answer.
const SealedReasoning = type("string.json.parse").to({
  provider: "string",
  "accountKey?": "string",
  model: "string",
  item: ReasoningItem,
});

/** A custom provider may speak the Responses API without running OpenAI's tools, so only these hosts count. */
export function openaiApi(model: Model): boolean {
  const host = URL.canParse(model.baseURL)
    ? new URL(model.baseURL).hostname
    : "";
  return (
    model.provider === CHATGPT_PROVIDER ||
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
  if (model.provider !== CHATGPT_PROVIDER || base.endsWith("/codex"))
    return `${base}/responses`;
  return `${base}/codex/responses`;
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

function sealReasoning(
  issuer: ReasoningIssuer,
  raw: unknown,
): string | undefined {
  const item = ReasoningItem(raw);
  if (item instanceof type.errors) return undefined;
  return JSON.stringify({ ...issuer, item });
}

function unsealReasoning(
  block: ContentBlock,
): typeof SealedReasoning.inferOut | undefined {
  const sealed =
    block.type === "redacted_thinking"
      ? block.data
      : block.type === "thinking"
        ? block.signature
        : undefined;
  if (sealed === undefined) return undefined;
  const reasoning = SealedReasoning(sealed);
  return reasoning instanceof type.errors ? undefined : reasoning;
}

/** Drops reasoning sealed for the Responses API, which any other provider would refuse or read as text. */
export function withoutSealedReasoning(turns: readonly Turn[]): Turn[] {
  return turns.map((turn) => ({
    ...turn,
    content: turn.content.flatMap((block): ContentBlock[] => {
      if (unsealReasoning(block) === undefined) return [block];
      return block.type === "thinking"
        ? [{ type: "thinking", thinking: block.thinking }]
        : [];
    }),
  }));
}

function reasoningItem(
  block: ContentBlock,
  issuer: ReasoningIssuer,
): Json | undefined {
  const sealed = unsealReasoning(block);
  if (
    sealed?.provider !== issuer.provider ||
    sealed.accountKey !== issuer.accountKey ||
    sealed.model !== issuer.model
  )
    return undefined;
  // With its id, an item is refused unless everything it led to follows, and hosted searches are not replayed.
  const { type: kind, summary, encrypted_content } = sealed.item;
  return { type: kind, summary, encrypted_content };
}

/** Reasoning is replayed only to `issuer`, and not at all without one. */
function turnToItems(
  turn: Turn,
  media: MediaData,
  issuer: ReasoningIssuer | undefined,
): Json[] {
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
  let textParts: Json[] = [];
  for (const block of turn.content) {
    if (block.type === "text") {
      if (textParts.length === 0)
        items.push({ role: "assistant", content: textParts });
      textParts.push({ type: "output_text", text: block.text });
    } else if (block.type === "tool_call") {
      items.push({
        type: "function_call",
        call_id: block.id,
        name: toolNames.encode(block.name),
        arguments: JSON.stringify(block.arguments),
      });
      textParts = [];
    } else if (issuer !== undefined) {
      const reasoning = reasoningItem(block, issuer);
      if (reasoning === undefined) continue;
      items.push(reasoning);
      textParts = [];
    }
  }
  return items.some((item) => item["type"] !== "reasoning") ? items : [];
}

/** Builds an OpenAI Responses / ChatGPT / xAI request payload from a Core inference input. */
function buildResponsesBody(
  input: Input,
  issuer: ReasoningIssuer,
  media: MediaData,
  config: {
    webSearch: boolean;
    isOpenai: boolean;
    promptCacheKey: string;
    defaultMaxTokens: number | undefined;
  },
): Json {
  const options = input.options ?? {};
  const { isOpenai } = config;
  const isChatGpt = issuer.provider === CHATGPT_PROVIDER;
  const systemText =
    options.systemPrompt ??
    input.turns
      .filter((turn) => turn.role === "system")
      .flatMap((turn) => turn.content)
      .map((block) => (block.type === "text" ? block.text : blockMarker(block)))
      .join("\n\n");
  const items = input.turns.flatMap((turn) =>
    turnToItems(turn, media, isOpenai ? issuer : undefined),
  );
  const tools: Json[] = input.tools.map((tool) => ({
    type: "function",
    name: toolNames.encode(tool.name),
    description: tool.description,
    parameters: tool.inputSchema,
    ...(isOpenai ? { strict: false } : {}),
  }));
  if (config.webSearch) tools.push({ type: "web_search" });
  const maxTokens = options.maxTokens ?? config.defaultMaxTokens;
  const effort = options.effort === "max" ? "high" : options.effort;
  return {
    model: issuer.model,
    input: items,
    stream: true,
    ...(systemText !== "" || isChatGpt ? { instructions: systemText } : {}),
    ...(isOpenai
      ? {
          store: false,
          parallel_tool_calls: true,
          prompt_cache_key: config.promptCacheKey,
        }
      : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(!isChatGpt && maxTokens !== undefined
      ? { max_output_tokens: maxTokens }
      : {}),
    ...(options.temperature !== undefined
      ? { temperature: options.temperature }
      : {}),
    ...(effort !== undefined ? { reasoning: { effort } } : {}),
    ...(isOpenai && effort !== undefined
      ? { include: ["reasoning.encrypted_content"] }
      : {}),
  };
}

function count(value: unknown): number {
  return typeof value === "number" ? value : 0;
}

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

function stripOpenAiCitations(text: string, flush = true): string {
  if (!text.includes("\uE200")) return text;
  const clean = text.replace(OPENAI_CITATION_MARKER, "");
  return flush ? clean.replace(OPENAI_CITATION_TAIL, "") : clean;
}

/** A part's citations, moved from offsets in that part to offsets in the whole reply, where it starts at `partStart`. */
function extractUrlCitations(part: Json, partStart: number): CitationBlock[] {
  const rawText = asString(part["text"]);
  const text = stripOpenAiCitations(rawText);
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
    const at = validSpan(ann["start_index"], ann["end_index"], rawText.length);
    const span = at
      ? validSpan(
          stripOpenAiCitations(rawText.slice(0, at.start)).length,
          stripOpenAiCitations(rawText.slice(0, at.end)).length,
          text.length,
        )
      : undefined;
    const source = title === undefined ? { uri: url } : { uri: url, title };
    citations.push(
      span
        ? {
            type: "citation",
            citedText: text.slice(span.start, span.end),
            source,
            textOffset: {
              start: partStart + span.start,
              end: partStart + span.end,
            },
          }
        : { type: "citation", citedText: title ?? url, source },
    );
  }
  return citations;
}

/** The wait a mid-stream error asks for, in seconds as a `Retry-After` header gives it. */
function retryAfter(error: Json): string | null {
  const [, wait, unit] = RETRY_WORDING.exec(asString(error["message"])) ?? [];
  if (wait === undefined) return null;
  const seconds = Number(wait) / (unit?.toLowerCase() === "ms" ? 1000 : 1);
  return String(Math.min(seconds, LONGEST_RETRY_SECONDS));
}

/** A mid-stream error. With no HTTP status, Core takes only `invalid_request_error` for a refused request. */
function streamFault(provider: string, error: Json): Fault {
  const rejected = FATAL_CODE.test(
    asString(error["code"]) || asString(error["type"]),
  );
  return new Fault(
    providerFailure(
      provider,
      undefined,
      rejected ? { ...error, type: "invalid_request_error" } : error,
      retryAfter(error),
    ),
  );
}

class ResponsesStream implements ProviderStream {
  private finished = false;
  private stopReason: StopReason = "end";
  private text = "";
  private partStart = 0;
  private pendingText = "";
  // Thinking streamed since the last block placed.
  private thinking = "";
  // Reasoning, calls and the text between them in stream order, as the next turn must replay them;
  // `placed` is how much of the text that is.
  private readonly blocks: (ContentBlock | CallSlot)[] = [];
  private placed = 0;
  private refusal = "";
  private readonly citations: CitationBlock[] = [];
  private readonly calls = new Map<string, CallSlot>();
  private usage: TokenUsage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    thinking: 0,
  };
  private model: string;

  /** Reasoning is kept for replay only when `seals`, since `issuer` names every custom endpoint alike. */
  constructor(
    private readonly issuer: ReasoningIssuer,
    private readonly seals: boolean,
    private readonly emit: (delta: InferenceDelta) => void,
  ) {
    this.model = issuer.model;
  }

  push(data: string): boolean {
    if (data === "[DONE]") return false;
    let event: Json;
    try {
      event = asObject(JSON.parse(data));
    } catch {
      throw malformed(
        this.issuer.provider,
        "malformed JSON in a response event",
      );
    }
    const kind = asString(event["type"]);
    switch (kind) {
      case "response.output_text.delta": {
        this.pushText(asString(event["delta"]));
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
        this.refusal += asString(event["delta"]);
        break;
      }
      case "response.output_item.added": {
        this.handleOutputItemAdded(event);
        break;
      }
      case "response.output_item.done": {
        this.handleOutputItemDone(event);
        break;
      }
      case "response.content_part.added": {
        this.pushText("", true);
        // Core joins a reply's text blocks with a newline, which offsets into the reply must count.
        this.partStart =
          this.text.length +
          this.blocks.filter((block) => block.type === "text").length;
        break;
      }
      case "response.function_call_arguments.delta": {
        const key = asString(event["item_id"]) || asString(event["call_id"]);
        const slot = this.calls.get(key) ?? [...this.calls.values()].at(-1);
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
        this.pushText("", true);
        const part = asObject(event["part"]);
        if (part["type"] === "output_text") {
          this.citations.push(...extractUrlCitations(part, this.partStart));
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
        throw streamFault(this.issuer.provider, asObject(response["error"]));
      }
      case "error": {
        const error = asObject(event["error"]);
        if (Object.keys(error).length > 0)
          throw streamFault(this.issuer.provider, error);
        // The flat form's `type` names the event, not the error.
        throw streamFault(this.issuer.provider, { ...event, type: undefined });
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
    const slot: CallSlot = {
      type: "call",
      id: callId,
      name,
      json: asString(item["arguments"]),
      cut: false,
    };
    this.placeThinking();
    this.placeText();
    this.blocks.push(slot);
    this.calls.set(key, slot);
    this.emit({ type: "tool_call", id: callId, name, argumentsJson: "" });
  }

  private handleOutputItemDone(event: Json): void {
    const item = asObject(event["item"]);
    this.markCut(item);
    const sealed = this.seals ? sealReasoning(this.issuer, item) : undefined;
    if (sealed === undefined) return;
    this.placeText();
    this.blocks.push(
      this.thinking === ""
        ? { type: "redacted_thinking", data: sealed }
        : { type: "thinking", thinking: this.thinking, signature: sealed },
    );
    this.thinking = "";
  }

  private markCut(item: Json): void {
    if (item["type"] !== "function_call" || item["status"] !== "incomplete")
      return;
    const callId = asString(item["call_id"]);
    // Some gateways give an item a new id in each event, so its call id is tried too.
    const call =
      this.calls.get(asString(item["id"]) || callId) ??
      [...this.calls.values()].find((slot) => slot.id === callId);
    if (call) call.cut = true;
  }

  private pushText(delta: string, flush = false): void {
    const chunk = this.pendingText + delta;
    if (chunk === "") return;
    const open = flush ? -1 : chunk.lastIndexOf("\uE200");
    const hold = open !== -1 && chunk.indexOf("\uE201", open + 1) === -1;
    this.pendingText = hold ? chunk.slice(open) : "";
    const head = hold ? chunk.slice(0, open) : chunk;
    const clean = stripOpenAiCitations(head, flush);
    if (clean === "") return;
    this.text += clean;
    this.emit({ type: "text", text: clean });
  }

  private placeThinking(): void {
    if (this.thinking !== "")
      this.blocks.push({ type: "thinking", thinking: this.thinking });
    this.thinking = "";
  }

  private placeText(): void {
    this.pushText("", true);
    if (this.text.length > this.placed)
      this.blocks.push({ type: "text", text: this.text.slice(this.placed) });
    this.placed = this.text.length;
  }

  private handleCompleted(kind: string, event: Json): void {
    this.pushText("", true);
    const response = asObject(event["response"]);
    this.model = asString(response["model"]) || this.model;
    this.readUsage(asObject(response["usage"]));
    // A call cut off mid-stream may get no event of its own, only its status here.
    const items = Array.isArray(response["output"]) ? response["output"] : [];
    for (const item of items) this.markCut(asObject(item));
    this.finished = true;
    const reason = asObject(response["incomplete_details"])["reason"];
    if (this.refusal !== "" || reason === "content_filter")
      this.stopReason = "refusal";
    else if (reason === "max_output_tokens") this.stopReason = "max-tokens";
    else if (kind === "response.completed" && this.calls.size > 0)
      this.stopReason = "tool-use";
  }

  output(): Output | undefined {
    if (!this.finished) return undefined;
    this.placeThinking();
    this.placeText();
    const content = this.blocks.map((block): ContentBlock => {
      if (block.type !== "call") return block;
      const { id, name, json, cut } = block;
      // Kept raw, as Core keeps arguments that do not parse, so a cut-off call is reported and never run.
      const args = cut ? { _raw: json } : parseArguments(json);
      return { type: "tool_call", id, name, arguments: args };
    });
    if (this.refusal !== "")
      content.push({ type: "refusal", reason: this.refusal });
    content.push(...this.citations);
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

function unauthorizedMessage(isChatGpt: boolean, isXai: boolean): string {
  if (isChatGpt)
    return "Your ChatGPT session was rejected or expired. Reconnect it in Settings.";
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
  const isChatGpt = model.provider === CHATGPT_PROVIDER;
  const isOpenai = openaiApi(model);
  const isXai = xaiApi(model);
  const native = isOpenai || isXai;
  const webSearch =
    options.capabilities?.webSearch ?? model.capabilities?.webSearch ?? native;
  const providerLabel = isChatGpt
    ? CHATGPT_PROVIDER
    : isXai
      ? XAI_PROVIDER
      : OPENAI_LABEL;
  const url = responsesUrl(model);

  return {
    async complete(input, context, signal) {
      const apiKey = resolveKey(model);
      const accountId = model.quirks?.["accountId"];
      const issuer = {
        provider: providerLabel,
        // Hashed, since it is saved with the conversation.
        accountKey:
          isChatGpt && accountId
            ? createHash("sha256").update(accountId).digest("hex").slice(0, 16)
            : undefined,
      };
      // From the run, so its calls reach one prompt cache even after compaction rewrites its first turns.
      const promptCacheKey = Bun.randomUUIDv5(context.runId, "url");
      const headers: Record<string, string> = {
        ...gatewayHeaders(url),
        "content-type": "application/json",
        authorization: `Bearer ${apiKey}`,
        ...(isChatGpt
          ? {
              "openai-beta": CHATGPT_RESPONSES_BETA,
              originator: CHATGPT_ORIGINATOR,
              session_id: promptCacheKey,
            }
          : {}),
        ...(isChatGpt && accountId ? { "chatgpt-account-id": accountId } : {}),
      };
      const call = providerCall({
        provider: providerLabel,
        url,
        headers,
        secrets: [apiKey],
        defaultModel: model.model,
        fetch: options.fetch,
        body: (req, modelId, media) =>
          buildResponsesBody(req, { ...issuer, model: modelId }, media, {
            webSearch,
            isOpenai,
            promptCacheKey,
            defaultMaxTokens: model.maxTokens,
          }),
        stream: (modelId, delta) =>
          new ResponsesStream({ ...issuer, model: modelId }, isOpenai, delta),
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
