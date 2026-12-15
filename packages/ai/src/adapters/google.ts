import {
  asObject,
  asString,
  blockMarker,
  Fault,
  malformed,
  providerCall,
  providerFailure,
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

type Json = Record<string, unknown>;
type Input = PortInput<"inference", "complete">;
type Output = PortOutput<"inference", "complete">;
type CitationBlock = Extract<ContentBlock, { type: "citation" }>;

const EFFORT_BUDGET: Readonly<Record<string, number>> = {
  low: 1024,
  medium: 8192,
  high: 24576,
  max: 32768,
};

/** A custom provider may speak Google's API without running Google's tools, so only Google's host counts. */
export const googleApi = (model: Model): boolean =>
  model.provider === "google-genai" &&
  URL.canParse(model.baseURL) &&
  new URL(model.baseURL).hostname === "generativelanguage.googleapis.com";

function resolveKey(model: Model): string {
  return typeof model.key === "function" ? model.key() : model.key;
}

function googleUrl(baseURL: string, modelId: string): string {
  const base = baseURL.replace(/\/+$/u, "");
  return `${base}/v1beta/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`;
}

function toMediaPart(
  block: Extract<ContentBlock, { type: "image" | "document" }>,
  media: MediaData,
): Json {
  const { source } = block;
  if (source.kind === "blob") {
    return {
      inlineData: {
        mimeType: source.mediaType,
        data: media.get(source.blob) ?? "",
      },
    };
  }
  if (source.kind === "url") {
    return { fileData: { mimeType: source.mediaType, fileUri: source.url } };
  }
  return {
    fileData: { mimeType: source.mediaType, fileUri: source.reference },
  };
}

function toContent(
  turn: Turn,
  media: MediaData,
  callNames: ReadonlyMap<string, string>,
): Json | undefined {
  if (turn.role === "system") return undefined;
  const parts: Json[] = [];
  for (const block of turn.content) {
    if (block.type === "citation") continue;
    if (block.type === "text") {
      parts.push({
        text: block.text,
        ...(block.signature ? { thoughtSignature: block.signature } : {}),
      });
    } else if (block.type === "thinking") {
      parts.push({
        thought: true,
        text: block.thinking,
        ...(block.signature ? { thoughtSignature: block.signature } : {}),
      });
    } else if (block.type === "image" || block.type === "document") {
      parts.push(toMediaPart(block, media));
    } else if (block.type === "tool_call") {
      parts.push({
        functionCall: { id: block.id, name: block.name, args: block.arguments },
        ...(block.signature ? { thoughtSignature: block.signature } : {}),
      });
    } else if (block.type === "tool_result") {
      const text = block.content
        .map((part) =>
          part.type === "text"
            ? part.text
            : part.type === "image" || part.type === "document"
              ? ""
              : blockMarker(part),
        )
        .filter((part) => part !== "")
        .join("\n");
      const name = callNames.get(block.callId) ?? block.callId;
      parts.push({
        functionResponse: {
          id: block.callId,
          name,
          response: block.isError === true ? { error: text } : { output: text },
        },
      });
      for (const part of block.content) {
        if (part.type === "image" || part.type === "document")
          parts.push(toMediaPart(part, media));
      }
    } else {
      parts.push({ text: blockMarker(block) });
    }
  }
  if (parts.length === 0) return undefined;
  return { role: turn.role === "assistant" ? "model" : "user", parts };
}

/** Builds a Google GenAI `streamGenerateContent` request body from a Core inference input. */
export function buildGoogleBody(
  input: Input,
  media: MediaData,
  config: { webSearch: boolean; webFetch: boolean; defaultMaxTokens?: number },
): Json {
  const options = input.options ?? {};
  const callNames = new Map<string, string>();
  for (const turn of input.turns) {
    for (const block of turn.content) {
      if (block.type === "tool_call") callNames.set(block.id, block.name);
    }
  }
  const systemText =
    options.systemPrompt ??
    input.turns
      .filter((turn) => turn.role === "system")
      .flatMap((turn) => turn.content)
      .map((block) => (block.type === "text" ? block.text : blockMarker(block)))
      .join("\n\n");
  const contents = input.turns
    .map((turn) => toContent(turn, media, callNames))
    .filter((entry): entry is Json => entry !== undefined);

  const tools: Json[] = [];
  if (input.tools.length > 0) {
    tools.push({
      functionDeclarations: input.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parameters: tool.inputSchema,
      })),
    });
  }
  if (config.webSearch) tools.push({ googleSearch: {} });
  if (config.webFetch) tools.push({ urlContext: {} });

  const generationConfig: Json = {};
  const maxTokens = options.maxTokens ?? config.defaultMaxTokens;
  if (maxTokens !== undefined) generationConfig["maxOutputTokens"] = maxTokens;
  if (options.temperature !== undefined)
    generationConfig["temperature"] = options.temperature;
  const thinkingOn = options.thinking?.enabled ?? options.effort !== undefined;
  if (thinkingOn) {
    const budget =
      options.thinking?.budgetTokens ??
      (options.effort ? EFFORT_BUDGET[options.effort] : undefined);
    generationConfig["thinkingConfig"] = {
      includeThoughts: true,
      ...(budget !== undefined ? { thinkingBudget: budget } : {}),
    };
  }

  return {
    contents,
    ...(systemText !== ""
      ? { systemInstruction: { parts: [{ text: systemText }] } }
      : {}),
    ...(tools.length > 0 ? { tools } : {}),
    ...(Object.keys(generationConfig).length > 0 ? { generationConfig } : {}),
  };
}

const count = (value: unknown): number =>
  typeof value === "number" ? value : 0;

const STOP: Readonly<Record<string, StopReason>> = {
  STOP: "end",
  MAX_TOKENS: "max-tokens",
  SAFETY: "refusal",
  RECITATION: "refusal",
  PROHIBITED_CONTENT: "refusal",
  BLOCKLIST: "refusal",
};

function extractGroundingCitations(grounding: Json): CitationBlock[] {
  const chunks = Array.isArray(grounding["groundingChunks"])
    ? grounding["groundingChunks"]
    : [];
  const supports = Array.isArray(grounding["groundingSupports"])
    ? grounding["groundingSupports"]
    : [];
  const citations: CitationBlock[] = [];
  for (const rawSupport of supports) {
    const support = asObject(rawSupport);
    const segment = asObject(support["segment"]);
    const text = asString(segment["text"]);
    // Proto3 JSON omits 0-valued integer fields such as startIndex = 0.
    const start =
      typeof segment["startIndex"] === "number" ? segment["startIndex"] : 0;
    const end =
      typeof segment["endIndex"] === "number" ? segment["endIndex"] : undefined;
    const indices = Array.isArray(support["groundingChunkIndices"])
      ? support["groundingChunkIndices"]
      : [];
    for (const index of indices) {
      if (typeof index !== "number") continue;
      const chunk = asObject(chunks[index]);
      const web = asObject(chunk["web"]);
      const uri = asString(web["uri"]);
      if (uri === "") continue;
      const title = typeof web["title"] === "string" ? web["title"] : undefined;
      const source = title === undefined ? { uri } : { uri, title };
      citations.push(
        end !== undefined && end > start
          ? {
              type: "citation",
              citedText: text || (title ?? uri),
              source,
              textOffset: { start, end },
            }
          : { type: "citation", citedText: text || (title ?? uri), source },
      );
    }
  }
  return citations;
}

class GoogleStream implements ProviderStream {
  private sawChunk = false;
  private stopReason: StopReason = "end";
  private readonly blocks: ContentBlock[] = [];
  private textSlot: Extract<ContentBlock, { type: "text" }> | undefined;
  private thinkingSlot: Extract<ContentBlock, { type: "thinking" }> | undefined;
  private readonly citations: CitationBlock[] = [];
  private hasCalls = false;
  private usage: TokenUsage = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    thinking: 0,
  };
  private model: string;
  private readonly emit: (delta: InferenceDelta) => void;

  constructor(model: string, emit: (delta: InferenceDelta) => void) {
    this.model = model;
    this.emit = emit;
  }

  push(data: string): boolean {
    if (data === "[DONE]") return false;
    let chunk: Json;
    try {
      chunk = asObject(JSON.parse(data));
    } catch {
      throw malformed("google", "malformed JSON in a chunk");
    }
    if (chunk["error"] !== undefined) {
      throw new Fault(
        providerFailure("google", undefined, asObject(chunk["error"])),
      );
    }
    this.sawChunk = true;
    this.model = asString(chunk["modelVersion"]) || this.model;
    if (asObject(chunk["usageMetadata"]) === chunk["usageMetadata"]) {
      this.readUsage(asObject(chunk["usageMetadata"]));
    }
    const candidates = Array.isArray(chunk["candidates"])
      ? chunk["candidates"]
      : [];
    const candidate = asObject(candidates[0]);
    const content = asObject(candidate["content"]);
    const parts = Array.isArray(content["parts"]) ? content["parts"] : [];
    for (const rawPart of parts) {
      const part = asObject(rawPart);
      const signature =
        typeof part["thoughtSignature"] === "string"
          ? part["thoughtSignature"]
          : undefined;
      if (part["thought"] === true && typeof part["text"] === "string") {
        const thought = part["text"];
        if (thought !== "") {
          if (!this.thinkingSlot) {
            this.thinkingSlot = {
              type: "thinking",
              thinking: thought,
              ...(signature ? { signature } : {}),
            };
            this.blocks.push(this.thinkingSlot);
          } else {
            this.thinkingSlot.thinking += thought;
            if (signature) this.thinkingSlot.signature = signature;
          }
          this.emit({ type: "thinking", thinking: thought });
        }
        continue;
      }
      if (typeof part["text"] === "string" && part["text"] !== "") {
        const text = part["text"];
        if (!this.textSlot) {
          this.textSlot = {
            type: "text",
            text,
            ...(signature ? { signature } : {}),
          };
          this.blocks.push(this.textSlot);
        } else {
          this.textSlot.text += text;
          if (signature) this.textSlot.signature = signature;
        }
        this.emit({ type: "text", text });
        continue;
      }
      if (asObject(part["functionCall"]) === part["functionCall"]) {
        const fn = asObject(part["functionCall"]);
        const name = asString(fn["name"]);
        if (name !== "") {
          const id = asString(fn["id"]) || `call_${crypto.randomUUID()}`;
          const args = asObject(fn["args"]);
          this.hasCalls = true;
          this.textSlot = undefined;
          this.thinkingSlot = undefined;
          this.blocks.push({
            type: "tool_call",
            id,
            name,
            arguments: args,
            ...(signature ? { signature } : {}),
          });
          this.emit({ type: "tool_call", id, name, argumentsJson: "" });
          this.emit({
            type: "tool_call",
            id,
            name,
            argumentsJson: JSON.stringify(args),
          });
        }
      }
    }
    if (
      asObject(candidate["groundingMetadata"]) ===
      candidate["groundingMetadata"]
    ) {
      this.citations.push(
        ...extractGroundingCitations(asObject(candidate["groundingMetadata"])),
      );
    }
    const finish = asString(candidate["finishReason"]);
    if (finish !== "") {
      this.stopReason = this.hasCalls ? "tool-use" : (STOP[finish] ?? "end");
    }
    return true;
  }

  output(): Output | undefined {
    if (!this.sawChunk) return undefined;
    const content = [...this.blocks, ...this.citations];
    return {
      turn: {
        role: "assistant",
        content,
        model: this.model,
        at: new Date().toISOString(),
      },
      usage: this.usage,
      stopReason: this.hasCalls ? "tool-use" : this.stopReason,
    };
  }

  private readUsage(meta: Json): void {
    const prompt = count(meta["promptTokenCount"]);
    const cached = count(meta["cachedContentTokenCount"]);
    const candidates = count(meta["candidatesTokenCount"]);
    const thoughts = count(meta["thoughtsTokenCount"]);
    this.usage = {
      input: Math.max(prompt - cached, 0),
      output: candidates + thoughts,
      cacheRead: cached,
      cacheWrite: 0,
      thinking: thoughts,
    };
  }
}

export type GoogleInferenceOptions = {
  fetch?: Fetch;
  onDelta?: OnDelta;
  capabilities?: Required<ModelCapabilities>;
};

/**
 * Creates a Core Inference adapter for Google GenAI (`streamGenerateContent?alt=sse`)
 * using `providerCall` from `@corbits-experimental/core-adapter-kit`.
 */
export function createGoogleInference(
  model: Model,
  options: GoogleInferenceOptions = {},
): Inference {
  const native = googleApi(model);
  const capabilities: Required<ModelCapabilities> = options.capabilities ?? {
    webSearch: model.capabilities?.webSearch ?? native,
    webFetch: model.capabilities?.webFetch ?? native,
  };

  return {
    complete(input, context, signal) {
      const apiKey = resolveKey(model);
      const modelId = input.source.model ?? model.model;
      const call = providerCall({
        provider: "google",
        url: googleUrl(model.baseURL, modelId),
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        secrets: [apiKey],
        defaultModel: model.model,
        fetch: options.fetch,
        body: (req, _model, media) =>
          buildGoogleBody(req, media, {
            webSearch: capabilities.webSearch,
            webFetch: capabilities.webFetch,
            ...(model.maxTokens !== undefined
              ? { defaultMaxTokens: model.maxTokens }
              : {}),
          }),
        stream: (resolvedModel, delta) =>
          new GoogleStream(resolvedModel, delta),
        onDelta: options.onDelta,
      });
      return call(input, context, signal);
    },
  };
}
