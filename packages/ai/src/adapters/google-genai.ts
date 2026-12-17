import {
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
import {
  textOf,
  type ContentBlock,
  type Inference,
  type PortInput,
  type PortOutput,
  type StopReason,
  type TokenUsage,
  type Turn,
} from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import { GOOGLE_FAMILY, matchesModelFamily } from "../families/index.ts";
import type { Model, ModelCapabilities } from "../models.ts";

type Json = Record<string, unknown>;
type Input = PortInput<"inference", "complete">;
type InputOptions = NonNullable<Input["options"]>;
type Output = PortOutput<"inference", "complete">;
type CitationBlock = Extract<ContentBlock, { type: "citation" }>;
type ToolResultBlock = Extract<ContentBlock, { type: "tool_result" }>;
type GooglePart = typeof Part.infer;
type GoogleContent = { role: "model" | "user"; parts: (Json | undefined)[] };
type GoogleInferenceOptions = {
  fetch?: Fetch;
  onDelta?: OnDelta;
  capabilities: Required<ModelCapabilities>;
};

const Part = type({
  "text?": "string",
  "thought?": "boolean",
  "thoughtSignature?": "string",
  "functionCall?": {
    "id?": "string",
    name: "string > 0",
    "args?": "Record<string, unknown>",
  },
  "toolCall?": "object",
  "toolResponse?": "object",
});
const StoredPart = type("string.json.parse").to(Part);

// Proto3 JSON omits zero-valued and empty fields, so each one has its default here.
const Grounding = type({
  groundingChunks: type({ "web?": { "uri?": "string", "title?": "string" } })
    .array()
    .default(() => []),
  groundingSupports: type({
    // Google measures offsets in bytes within parts that the stream can merge.
    "segment?": { "text?": "string" },
    groundingChunkIndices: type("number[]").default(() => []),
  })
    .array()
    .default(() => []),
});
const Usage = type({
  promptTokenCount: "number = 0",
  cachedContentTokenCount: "number = 0",
  candidatesTokenCount: "number = 0",
  thoughtsTokenCount: "number = 0",
});
const Candidate = type({
  "content?": { parts: Part.array().default(() => []) },
  "groundingMetadata?": Grounding,
  "finishReason?": "string",
});
const Chunk = type("string.json.parse").to({
  "error?": "Record<string, unknown>",
  "modelVersion?": "string",
  "usageMetadata?": Usage,
  "promptFeedback?": { "blockReason?": "string" },
  candidates: Candidate.array().default(() => []),
});

const PROVIDER = "google";
// Core 0.47 stores opaque state as strings and rejects extra block fields.
const GOOGLE_STATE_PREFIX = "google:";
const GEMINI_MAJOR = /(?:^|\/)gemini-(\d+)/iu;
const XHIGH_MODELS = /(?:^|\/)gemini-4-(?:neon|hydrogen)(?:-|$)/iu;
const EFFORT_BUDGET = { low: 1024, medium: 8192, high: 24576, max: 32768 };

// Every other reason, such as MALFORMED_FUNCTION_CALL or CONTINUATION, leaves the turn incomplete.
const STOP_REASONS: ReadonlyMap<string, StopReason> = new Map([
  ["STOP", "end"],
  ["MAX_TOKENS", "max-tokens"],
  ["SAFETY", "refusal"],
  ["RECITATION", "refusal"],
  ["LANGUAGE", "refusal"],
  ["BLOCKLIST", "refusal"],
  ["PROHIBITED_CONTENT", "refusal"],
  ["SPII", "refusal"],
]);

/** A custom provider may speak Google's API without running Google's tools, so only Google's host counts. */
export function googleApi(model: Model): boolean {
  return (
    model.provider === "google-genai" &&
    URL.canParse(model.baseURL) &&
    new URL(model.baseURL).hostname === "generativelanguage.googleapis.com"
  );
}

export function supportsCombinedHostedTools(modelId: string): boolean {
  return Number(GEMINI_MAJOR.exec(modelId)?.[1]) >= 3;
}

function googleUrl(baseURL: string, modelId: string): string {
  const base = baseURL.replace(/\/+$/u, "");
  return `${base}/v1beta/models/${encodeURIComponent(modelId)}:streamGenerateContent?alt=sse`;
}

export function isGoogleThinking(block: ContentBlock, model?: string): boolean {
  let state: string | undefined;
  if (block.type === "thinking") state = block.signature;
  else if (block.type === "redacted_thinking") state = block.data;
  else return false;
  // Use older model labels only to exclude legacy state from foreign replay.
  return (
    state?.startsWith(GOOGLE_STATE_PREFIX) === true ||
    (model !== undefined && matchesModelFamily(model, GOOGLE_FAMILY))
  );
}

/** Rejoins the text that `GoogleStream` split to keep each signature on its own part. */
export function joinSignedText(
  content: readonly ContentBlock[],
): ContentBlock[] {
  const joined: ContentBlock[] = [];
  let signedRun = false;
  for (const block of content) {
    const last = joined.at(-1);
    if (
      block.type === "text" &&
      last?.type === "text" &&
      (signedRun || block.signature !== undefined)
    ) {
      joined[joined.length - 1] = {
        type: "text",
        text: last.text + block.text,
      };
      signedRun = true;
      continue;
    }
    joined.push(block);
    signedRun = block.type === "text" && block.signature !== undefined;
  }
  return joined;
}

function signed(signature: string | undefined): Json {
  if (!signature) return {};
  return { thoughtSignature: signature };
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
  let fileUri: string;
  if (source.kind === "url") fileUri = source.url;
  else fileUri = source.reference;
  return { fileData: { mimeType: source.mediaType, fileUri } };
}

function toToolResult(
  block: ToolResultBlock,
  name: string,
  media: MediaData,
): Json {
  const texts: string[] = [];
  const parts: Json[] = [];
  for (const item of block.content) {
    if (item.type === "image" || item.type === "document") {
      parts.push(toMediaPart(item, media));
    } else if (item.type === "text") {
      if (item.text !== "") texts.push(item.text);
    } else {
      texts.push(blockMarker(item));
    }
  }
  const output = texts.join("\n");
  let response: Json = { output };
  if (block.isError) response = { error: output };
  const functionResponse: Json = { id: block.callId, name, response };
  if (parts.length > 0) functionResponse["parts"] = parts;
  return { functionResponse };
}

function toPart(
  block: Exclude<ContentBlock, ToolResultBlock>,
  media: MediaData,
): Json | undefined {
  if (block.type === "citation") return;
  if (block.type === "text")
    return { text: block.text, ...signed(block.signature) };
  if (block.type === "thinking") {
    if (!block.signature?.startsWith(GOOGLE_STATE_PREFIX)) return;
    return {
      thought: true,
      text: block.thinking,
      ...signed(block.signature.slice(GOOGLE_STATE_PREFIX.length)),
    };
  }
  if (block.type === "redacted_thinking") {
    if (!block.data.startsWith(GOOGLE_STATE_PREFIX)) return;
    const part = StoredPart(block.data.slice(GOOGLE_STATE_PREFIX.length));
    if (!(part instanceof type.errors)) return part;
    return;
  }
  if (block.type === "image" || block.type === "document")
    return toMediaPart(block, media);
  if (block.type === "tool_call")
    return {
      functionCall: { id: block.id, name: block.name, args: block.arguments },
      ...signed(block.signature),
    };
  return { text: blockMarker(block) };
}

function toContents(turns: Turn[], media: MediaData): GoogleContent[] {
  const contents: GoogleContent[] = [];
  const calls = new Map<string, { name: string; index: number }>();
  let responses: GoogleContent | undefined;
  let responseIndex = 0;
  for (const turn of turns) {
    if (turn.role === "system") continue;
    const parts: Json[] = [];
    let role: GoogleContent["role"] = "user";
    if (turn.role === "assistant") {
      role = "model";
      calls.clear();
      responses = undefined;
      responseIndex = contents.length + 1;
    }
    contents.push({ role, parts });
    for (const block of turn.content) {
      if (block.type === "tool_result") {
        const call = calls.get(block.callId);
        if (!call) continue;
        if (!responses) {
          responses = { role: "user", parts: [] };
          contents.splice(responseIndex, 0, responses);
        }
        responses.parts[call.index] = toToolResult(block, call.name, media);
        continue;
      }
      if (role === "model" && block.type === "tool_call")
        calls.set(block.id, { name: block.name, index: calls.size });
      const part = toPart(block, media);
      if (part) parts.push(part);
    }
  }
  return contents
    .map(({ role, parts }) => ({
      role,
      parts: parts.filter((part) => part !== undefined),
    }))
    .filter(({ parts }) => parts.length > 0);
}

function toThinkingConfig(
  options: InputOptions,
  modelId: string,
  combinesTools: boolean,
): Json | undefined {
  const enabled = options.thinking?.enabled ?? options.effort !== undefined;
  if (!enabled) return undefined;
  if (!combinesTools) {
    let thinkingBudget = options.thinking?.budgetTokens;
    if (thinkingBudget === undefined && options.effort)
      thinkingBudget = EFFORT_BUDGET[options.effort];
    return { includeThoughts: true, thinkingBudget };
  }
  let thinkingLevel = options.effort?.toUpperCase();
  if (options.effort === "max") {
    thinkingLevel = "HIGH";
    if (XHIGH_MODELS.test(modelId)) thinkingLevel = "XHIGH";
  }
  return { includeThoughts: true, thinkingLevel };
}

function toSystemText(turns: Turn[]): string {
  const paragraphs: string[] = [];
  for (const turn of turns) {
    if (turn.role !== "system") continue;
    for (const block of turn.content) {
      if (block.type === "text") paragraphs.push(block.text);
      else if (block.type !== "thinking" && block.type !== "redacted_thinking")
        paragraphs.push(blockMarker(block));
    }
  }
  return paragraphs.join("\n\n");
}

function buildGoogleBody(
  input: Input,
  modelId: string,
  media: MediaData,
  capabilities: Required<ModelCapabilities>,
  defaultMaxTokens: number | undefined,
): Json {
  const options = input.options ?? {};
  const combinesTools = supportsCombinedHostedTools(modelId);
  const hasFunctions = input.tools.length > 0;
  const systemText = options.systemPrompt ?? toSystemText(input.turns);
  let systemInstruction: Json | undefined;
  if (systemText !== "") systemInstruction = { parts: [{ text: systemText }] };
  const tools: Json[] = [];
  if (hasFunctions) {
    tools.push({
      functionDeclarations: input.tools.map((tool) => ({
        name: tool.name,
        description: tool.description,
        parametersJsonSchema: tool.inputSchema,
      })),
    });
  }
  if (!hasFunctions || combinesTools) {
    if (capabilities.webSearch) tools.push({ googleSearch: {} });
    if (capabilities.webFetch) tools.push({ urlContext: {} });
  }
  let toolConfig: Json | undefined;
  if (hasFunctions && tools.length > 1)
    toolConfig = { includeServerSideToolInvocations: true };

  return {
    contents: toContents(input.turns, media),
    systemInstruction,
    tools,
    toolConfig,
    generationConfig: {
      maxOutputTokens: options.maxTokens ?? defaultMaxTokens,
      temperature: options.temperature,
      thinkingConfig: toThinkingConfig(options, modelId, combinesTools),
    },
  };
}

function toCitations({
  groundingChunks,
  groundingSupports,
}: typeof Grounding.infer): CitationBlock[] {
  const citations: CitationBlock[] = [];
  for (const { segment, groundingChunkIndices } of groundingSupports) {
    for (const index of groundingChunkIndices) {
      const web = groundingChunks[index]?.web;
      if (!web?.uri) continue;
      const { uri, title } = web;
      citations.push({
        type: "citation",
        citedText: segment?.text ?? title ?? uri,
        source: { uri, ...(title !== undefined && { title }) },
      });
    }
  }
  return citations;
}

function toUsage(usage: typeof Usage.infer): TokenUsage {
  return {
    input: Math.max(usage.promptTokenCount - usage.cachedContentTokenCount, 0),
    output: usage.candidatesTokenCount + usage.thoughtsTokenCount,
    cacheRead: usage.cachedContentTokenCount,
    cacheWrite: 0,
    thinking: usage.thoughtsTokenCount,
  };
}

function toStopReason(finishReason: string): StopReason {
  const stopReason = STOP_REASONS.get(finishReason);
  if (stopReason !== undefined) return stopReason;
  if (finishReason === "CONTINUATION")
    throw malformed(PROVIDER, "CONTINUATION requires a resume token");
  throw new Fault(
    providerFailure(PROVIDER, undefined, {
      message: `generation stopped with ${finishReason}`,
    }),
  );
}

class GoogleStream implements ProviderStream {
  private stopReason: StopReason | undefined;
  private readonly blocks: ContentBlock[] = [];
  private readonly grounding = Grounding.assert({});
  private usage = toUsage(Usage.assert({}));
  private model: string;
  private readonly emit: (delta: InferenceDelta) => void;

  constructor(model: string, emit: (delta: InferenceDelta) => void) {
    this.model = model;
    this.emit = emit;
  }

  push(data: string): boolean {
    if (data === "[DONE]") return false;
    const chunk = Chunk(data);
    if (chunk instanceof type.errors)
      throw malformed(PROVIDER, `invalid chunk: ${chunk.summary}`);
    if (chunk.error)
      throw new Fault(providerFailure(PROVIDER, undefined, chunk.error));
    if (chunk.modelVersion) this.model = chunk.modelVersion;
    if (chunk.usageMetadata) this.usage = toUsage(chunk.usageMetadata);
    if (chunk.promptFeedback?.blockReason) {
      this.blocks.push({
        type: "refusal",
        reason: `Google blocked the prompt: ${chunk.promptFeedback.blockReason}`,
      });
      this.stopReason = "refusal";
    }
    const candidate = chunk.candidates[0];
    if (candidate === undefined) return true;
    const parts = candidate.content?.parts;
    if (this.stopReason === "end" && parts?.length)
      throw malformed(PROVIDER, "candidate content followed STOP");
    parts?.forEach((part) => this.addPart(part));
    if (candidate.groundingMetadata) {
      this.grounding.groundingChunks.push(
        ...candidate.groundingMetadata.groundingChunks,
      );
      this.grounding.groundingSupports.push(
        ...candidate.groundingMetadata.groundingSupports,
      );
    }
    if (
      candidate.finishReason &&
      (this.stopReason === undefined || this.stopReason === "end")
    ) {
      this.stopReason = toStopReason(candidate.finishReason);
      if (this.stopReason === "refusal" && !textOf(this.blocks)) {
        this.blocks.push({
          type: "refusal",
          reason: `Google stopped the response: ${candidate.finishReason}`,
        });
      }
    }
    return true;
  }

  output(): Output | undefined {
    if (this.stopReason === undefined) return undefined;
    let content = this.blocks;
    let stopReason = this.stopReason;
    // Core dispatches tool_call blocks even when the stop reason is a refusal.
    if (stopReason !== "end") {
      content = content.filter((block) => block.type !== "tool_call");
    } else if (content.some((block) => block.type === "tool_call")) {
      stopReason = "tool-use";
    }
    return {
      turn: {
        role: "assistant",
        content: [...content, ...toCitations(this.grounding)],
        model: this.model,
        at: new Date().toISOString(),
      },
      usage: this.usage,
      stopReason,
    };
  }

  private addPart(part: GooglePart): void {
    if (part.functionCall) {
      this.addCall(part.functionCall, part.thoughtSignature);
    } else if (part.toolCall || part.toolResponse) {
      this.addStored(part);
    } else if (part.thought) {
      this.addThinking(part.text ?? "", part.thoughtSignature);
    } else if (part.text !== undefined) {
      this.addText(part.text, part.thoughtSignature);
    } else if (part.thoughtSignature) {
      this.addStored(part);
    }
  }

  private addCall(
    call: NonNullable<GooglePart["functionCall"]>,
    signature: string | undefined,
  ): void {
    const { name, args = {} } = call;
    const id = call.id ?? `call_${crypto.randomUUID()}`;
    this.blocks.push({
      type: "tool_call",
      id,
      name,
      arguments: args,
      ...(signature && { signature }),
    });
    this.emit({ type: "tool_call", id, name, argumentsJson: "" });
    this.emit({
      type: "tool_call",
      id,
      name,
      argumentsJson: JSON.stringify(args),
    });
  }

  private addThinking(thinking: string, signature: string | undefined): void {
    if (thinking === "" && !signature) return;
    const last = this.blocks.at(-1);
    if (
      !signature &&
      last?.type === "thinking" &&
      last.signature === GOOGLE_STATE_PREFIX
    ) {
      last.thinking += thinking;
    } else {
      this.blocks.push({
        type: "thinking",
        thinking,
        signature: GOOGLE_STATE_PREFIX + (signature ?? ""),
      });
    }
    if (thinking !== "") this.emit({ type: "thinking", thinking });
  }

  // Google requires a signature to return on the part it came with, even a part whose text is empty.
  private addText(text: string, signature: string | undefined): void {
    if (text === "" && !signature) return;
    const last = this.blocks.at(-1);
    if (!signature && last?.type === "text" && last.signature === undefined) {
      last.text += text;
    } else {
      this.blocks.push({
        type: "text",
        text,
        ...(signature && { signature }),
      });
    }
    if (text !== "") this.emit({ type: "text", text });
  }

  private addStored(part: GooglePart): void {
    this.blocks.push({
      type: "redacted_thinking",
      data: GOOGLE_STATE_PREFIX + JSON.stringify(part),
    });
  }
}

export function createGoogleInference(
  model: Model,
  options: GoogleInferenceOptions,
): Inference {
  const { capabilities, onDelta, fetch = globalThis.fetch } = options;
  return {
    complete(input, context, signal) {
      let apiKey = model.key;
      if (typeof apiKey === "function") apiKey = apiKey();
      const call = providerCall({
        provider: PROVIDER,
        url: googleUrl(model.baseURL, input.source.model ?? model.model),
        headers: {
          "content-type": "application/json",
          "x-goog-api-key": apiKey,
        },
        secrets: [apiKey],
        defaultModel: model.model,
        fetch: (url, init) => fetch(url, { ...init, redirect: "error" }),
        body: (req, modelId, media) =>
          buildGoogleBody(req, modelId, media, capabilities, model.maxTokens),
        stream: (modelId, delta) => new GoogleStream(modelId, delta),
        onDelta,
      });
      return call(input, context, signal);
    },
  };
}
