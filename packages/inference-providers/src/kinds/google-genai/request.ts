// The Gemini `streamGenerateContent` body for one `inference.complete` input. Blocks Gemini cannot
// carry become text with a marker instead of failing the call.
import {
  blockMarker,
  Fault,
  toolNameCodec,
  type MediaData,
} from "@corbits-experimental/core-adapter-kit";
import {
  failure,
  type ContentBlock,
  type InferenceOptions,
  type Turn,
} from "@corbits-experimental/core-protocol";
import type { Effort } from "../../types.ts";
import { isJson, type Input, type Json } from "../../wire.ts";

// Gemini takes function names of 64 characters that start with a letter or an underscore.
export const toolNames = toolNameCodec(64);

type Media = Extract<ContentBlock, { type: "image" }>["source"];
type ToolResult = Extract<ContentBlock, { type: "tool_result" }>;

// Gemini 3 models take a thinking level named as the efforts are; a request with both a level and
// a budget is refused, so they get exactly one.
const THINKING_LEVEL = new Set([
  "gemini-3-flash-preview",
  "gemini-3.1-pro-preview",
  "gemini-3.5-flash",
  "gemini-3.6-flash",
  "gemini-3.8-flash",
  "gemini-3.5-flash-lite",
  "gemini-4-argon",
]);
// Image models with no thinking setting an effort could map to.
const NO_EFFORT = new Set(["gemini-2.5-flash-image", "gemini-3.1-flash-image"]);
const BUDGET: Readonly<Record<Effort, number>> = {
  low: 1024,
  medium: 8192,
  high: 24576,
  max: 24576,
};

function thinkingConfig(
  model: string,
  options: InferenceOptions,
): Json | undefined {
  const effort = NO_EFFORT.has(model) ? undefined : options.effort;
  if (effort === undefined) return undefined;
  if (THINKING_LEVEL.has(model)) {
    // "high" is the top level, so "max" maps onto it.
    return {
      thinkingLevel: effort === "max" ? "high" : effort,
      includeThoughts: true,
    };
  }
  const budget = BUDGET[effort];
  // maxOutputTokens counts thought tokens, so a budget at or above it leaves no room to answer.
  const { maxTokens } = options;
  if (maxTokens !== undefined && maxTokens <= budget) {
    const message = `effort "${effort}" on ${model} needs a thinking budget of ${String(budget)} tokens; set maxTokens above it`;
    throw new Fault(
      failure({ message, code: "invalid-request", retryable: false }),
    );
  }
  return { thinkingBudget: budget, includeThoughts: true };
}

function generationConfig(
  model: string,
  options: InferenceOptions,
  extra: Json,
): Json | undefined {
  const config: Json = { ...extra };
  if (options.maxTokens !== undefined)
    config["maxOutputTokens"] = options.maxTokens;
  if (options.temperature !== undefined)
    config["temperature"] = options.temperature;
  const thinking = thinkingConfig(model, options);
  if (thinking !== undefined) config["thinkingConfig"] = thinking;
  return Object.keys(config).length === 0 ? undefined : config;
}

function mediaPart(source: Media, media: MediaData): Json {
  if (source.kind === "blob") {
    const data = media.get(source.blob) ?? "";
    return { inlineData: { mimeType: source.mediaType, data } };
  }
  const fileUri = source.kind === "url" ? source.url : source.reference;
  return { fileData: { mimeType: source.mediaType, fileUri } };
}

const signed = (part: Json, signature: string | undefined): Json =>
  signature === undefined ? part : { ...part, thoughtSignature: signature };

function parseObject(text: string): Json | undefined {
  try {
    const value: unknown = JSON.parse(text);
    return isJson(value) ? value : undefined;
  } catch {
    return undefined;
  }
}

// Gemini's `functionResponse` names the function, where a tool result names only its call, and
// its `response` is an object: a result whose text is one already passes as it is.
function functionResponse(
  block: ToolResult,
  names: ReadonlyMap<string, string>,
): Json {
  const text = block.content
    .map((part) => (part.type === "text" ? part.text : blockMarker(part)))
    .join("\n");
  const response =
    parseObject(text) ??
    (block.isError === true ? { error: text } : { result: text });
  const name = names.get(block.callId) ?? block.callId;
  return { functionResponse: { name: toolNames.encode(name), response } };
}

function part(
  block: ContentBlock,
  media: MediaData,
  names: ReadonlyMap<string, string>,
): Json {
  switch (block.type) {
    case "text":
      return signed({ text: block.text }, block.signature);
    case "thinking":
      return signed({ text: block.thinking, thought: true }, block.signature);
    case "image":
      return signed(mediaPart(block.source, media), block.signature);
    case "document":
    case "audio":
    case "video":
      return mediaPart(block.source, media);
    case "tool_call":
      return signed(
        {
          functionCall: {
            name: toolNames.encode(block.name),
            args: block.arguments,
          },
        },
        block.signature,
      );
    case "tool_result":
      return functionResponse(block, names);
    case "refusal":
      return { text: block.reason };
    default:
      return { text: blockMarker(block) };
  }
}

type Content = { readonly role: "model" | "user"; readonly parts: Json[] };

/**
 * The turns as Gemini's contents. Core appends each tool result as a turn of its own, and Gemini
 * wants every response to a model turn's calls in the one content after it, so consecutive user
 * turns become one content, their function responses first.
 */
function contents(
  turns: readonly Turn[],
  media: MediaData,
  names: ReadonlyMap<string, string>,
): Content[] {
  const out: Content[] = [];
  for (const turn of turns) {
    const role = turn.role === "assistant" ? "model" : "user";
    const parts = turn.content.map((block) => part(block, media, names));
    const last = out.at(-1);
    if (role === "user" && last?.role === "user") {
      const merged = [...last.parts, ...parts];
      out[out.length - 1] = {
        role,
        parts: [
          ...merged.filter((one) => "functionResponse" in one),
          ...merged.filter((one) => !("functionResponse" in one)),
        ],
      };
    } else out.push({ role, parts });
  }
  return out;
}

export function buildBody(
  input: Input,
  model: string,
  media: MediaData,
  extra: Json,
): Json {
  const options = input.options ?? {};
  const turns = input.turns.filter((turn) => turn.role !== "system");
  const system =
    options.systemPrompt ??
    input.turns
      .filter((turn) => turn.role === "system")
      .flatMap((turn) => turn.content)
      .map((block) => (block.type === "text" ? block.text : blockMarker(block)))
      .join("\n\n");
  const names = new Map<string, string>();
  for (const block of input.turns.flatMap((turn) => turn.content)) {
    if (block.type === "tool_call") names.set(block.id, block.name);
  }
  // `parametersJsonSchema` takes the JSON Schema a tool declares as it is; `parameters` takes only
  // Gemini's OpenAPI subset.
  const declarations = input.tools.map((tool) => ({
    name: toolNames.encode(tool.name),
    description: tool.description,
    parametersJsonSchema: tool.inputSchema,
  }));
  const config = generationConfig(model, options, extra);
  return {
    contents: contents(turns, media, names),
    ...(system === ""
      ? {}
      : { systemInstruction: { parts: [{ text: system }] } }),
    ...(declarations.length > 0
      ? { tools: [{ functionDeclarations: declarations }] }
      : {}),
    ...(config === undefined ? {} : { generationConfig: config }),
  };
}
