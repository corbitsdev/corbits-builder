// The Responses request body for one `inference.complete` input, in a backend's dialect.
import { createHash } from "node:crypto";
import {
  blockMarker,
  toolNameCodec,
  type MediaData,
} from "@corbits-experimental/core-adapter-kit";
import type { ContentBlock, Turn } from "@corbits-experimental/core-protocol";
import { isTextLikeMediaType, type Input, type Json } from "../wire.ts";
import type { Dialect } from "./dialect.ts";

// Every Responses backend takes function names of `^[a-zA-Z0-9_-]{1,64}$`.
export const toolNames = toolNameCodec(64);

type ToolResult = Extract<ContentBlock, { type: "tool_result" }>;
type TextKind = "input_text" | "output_text";

// A reasoning item's `encrypted_content` only the backend that issued it can read, and only for
// the model it was issued for. The tag records which backend that was, inside the signature,
// because a turn records only the model.
const TAG_END = ":";

export function signatureTag(provider: string, baseUrl: string): string {
  let host = "";
  try {
    host = new URL(baseUrl).hostname;
  } catch {
    host = baseUrl;
  }
  return `${provider}@${host.replaceAll(TAG_END, "")}`;
}

export const tagSignature = (tag: string, encrypted: string): string =>
  `${tag}${TAG_END}${encrypted}`;

function replayable(
  turn: Turn,
  model: string,
  tag: string,
  signature: string,
): string | undefined {
  if (turn.model !== undefined && turn.model !== model) return undefined;
  const at = signature.indexOf(TAG_END);
  if (at === -1 || signature.slice(0, at) !== tag) return undefined;
  return signature.slice(at + 1);
}

function toolResultText(block: ToolResult): string {
  const text = block.content
    .map((part) =>
      part.type === "text"
        ? part.text
        : `[unsupported ${part.type} content omitted]`,
    )
    .join("\n");
  // The wire has no error flag.
  return block.isError === true ? `<error>\n${text}\n</error>` : text;
}

function contentPart(
  block: ContentBlock,
  textKind: TextKind,
  media: MediaData,
): Json | undefined {
  switch (block.type) {
    case "text":
      return { type: textKind, text: block.text };
    case "image": {
      const { source } = block;
      if (source.kind === "blob") {
        const data = media.get(source.blob) ?? "";
        return {
          type: "input_image",
          image_url: `data:${source.mediaType};base64,${data}`,
        };
      }
      if (source.kind === "url")
        return { type: "input_image", image_url: source.url };
      return { type: "input_image", file_id: source.reference };
    }
    case "document": {
      const { source } = block;
      if (source.kind === "file-reference")
        return { type: "input_file", file_id: source.reference };
      if (source.kind === "blob" && isTextLikeMediaType(source.mediaType)) {
        // input_file refuses text types, so their text goes inline.
        const data = media.get(source.blob) ?? "";
        return {
          type: textKind,
          text: new TextDecoder().decode(Buffer.from(data, "base64")),
        };
      }
      if (source.kind === "blob" && source.mediaType === "application/pdf") {
        const data = media.get(source.blob) ?? "";
        return {
          type: "input_file",
          filename: "document.pdf",
          file_data: `data:application/pdf;base64,${data}`,
        };
      }
      return { type: textKind, text: blockMarker(block) };
    }
    case "refusal":
      // Only a typed assistant message takes a refusal part.
      return textKind === "output_text"
        ? { type: "refusal", refusal: block.reason }
        : { type: textKind, text: block.reason };
    case "citation":
    case "redacted_thinking":
      // Provider metadata with no input shape; nothing the model needs is lost.
      return undefined;
    case "thinking":
    case "tool_call":
    case "tool_result":
      return undefined;
    default:
      return { type: textKind, text: blockMarker(block) };
  }
}

type ItemContext = {
  readonly dialect: Dialect;
  readonly model: string;
  readonly tag: string;
  readonly media: MediaData;
};

function items(turn: Turn, context: ItemContext): Json[] {
  const out: Json[] = [];
  const role = turn.role;
  const typed = context.dialect.contentShape === "typed";
  const textKind: TextKind =
    typed && role === "assistant" ? "output_text" : "input_text";
  let parts: Json[] = [];
  const flush = (): void => {
    if (parts.length === 0) return;
    const textOnly = parts.every((part) => part["type"] === textKind);
    const content =
      !typed && textOnly
        ? parts.map((part) => String(part["text"])).join("")
        : parts;
    out.push({ type: "message", role, content });
    parts = [];
  };
  for (const block of turn.content) {
    if (block.type === "tool_call") {
      flush();
      out.push({
        type: "function_call",
        name: toolNames.encode(block.name),
        arguments: JSON.stringify(block.arguments),
        call_id: block.id,
      });
    } else if (block.type === "tool_result") {
      flush();
      out.push({
        type: "function_call_output",
        call_id: block.callId,
        output: toolResultText(block),
      });
    } else if (block.type === "thinking") {
      if (block.signature === undefined || block.signature === "") continue;
      const encrypted = replayable(
        turn,
        context.model,
        context.tag,
        block.signature,
      );
      if (encrypted === undefined) continue;
      flush();
      out.push({
        type: "reasoning",
        summary: [],
        encrypted_content: encrypted,
      });
    } else {
      const part = contentPart(block, textKind, context.media);
      if (part !== undefined) parts.push(part);
    }
  }
  flush();
  return out;
}

// A duplicated call id is refused on the wire; the last one is kept, as a duplicate is most often
// a corrected retry.
function dedupeToolItems(input: Json[]): Json[] {
  const last = new Map<string, number>();
  const key = (item: Json): string | undefined =>
    item["type"] === "function_call" || item["type"] === "function_call_output"
      ? `${String(item["type"])}:${String(item["call_id"])}`
      : undefined;
  input.forEach((item, index) => {
    const k = key(item);
    if (k !== undefined) last.set(k, index);
  });
  return input.filter((item, index) => {
    const k = key(item);
    return k === undefined || last.get(k) === index;
  });
}

/**
 * The cache-routing key of a conversation: stable across its requests, since only its first turn,
 * the source and the model decide it. With `store: false` it is the only signal that keeps a
 * conversation on one cache shard.
 */
export function derivePromptCacheKey(
  sourceId: string,
  model: string,
  first: Turn | undefined,
): string | undefined {
  if (first === undefined) return undefined;
  const { at: _at, ...stable } = first;
  const hex = createHash("sha256")
    .update(JSON.stringify([sourceId, model, stable]))
    .digest("hex");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20, 32)}`;
}

export type BodyOptions = {
  readonly dialect: Dialect;
  readonly tag: string;
  readonly promptCacheKey: string | undefined;
};

export function buildBody(
  input: Input,
  model: string,
  media: MediaData,
  options: BodyOptions,
): Json {
  const { dialect } = options;
  const settings = input.options ?? {};
  const system =
    settings.systemPrompt ??
    input.turns
      .filter((turn) => turn.role === "system")
      .flatMap((turn) => turn.content)
      .map((block) => (block.type === "text" ? block.text : blockMarker(block)))
      .join("\n\n");
  const context: ItemContext = { dialect, model, tag: options.tag, media };
  const conversation = dedupeToolItems(
    input.turns
      .filter((turn) => turn.role !== "system")
      .flatMap((turn) => items(turn, context)),
  );
  const lead: Json[] = [];
  if (system !== "") {
    const text = dialect.wrapSystemPrompt(system);
    const content =
      dialect.system.shape === "string" ? text : [{ type: "input_text", text }];
    lead.push({ type: "message", role: dialect.system.role, content });
  }
  const tools = input.tools.map((tool) => ({
    type: "function",
    name: toolNames.encode(tool.name),
    description: tool.description,
    parameters: tool.inputSchema,
    ...(dialect.lenientTools ? { strict: false } : {}),
  }));
  const effort = dialect.effort(model, settings.effort);
  const reasoning: Json = {
    ...(dialect.reasoningSummary === undefined
      ? {}
      : { summary: dialect.reasoningSummary }),
    ...(effort === undefined ? {} : { effort }),
  };
  return {
    model,
    input: [...lead, ...conversation],
    store: false,
    stream: true,
    include: ["reasoning.encrypted_content"],
    ...(tools.length > 0 ? { tools, tool_choice: "auto" } : {}),
    ...(dialect.parallelToolCalls === undefined
      ? {}
      : { parallel_tool_calls: dialect.parallelToolCalls }),
    ...(dialect.maxOutputTokens && settings.maxTokens !== undefined
      ? { max_output_tokens: settings.maxTokens }
      : {}),
    ...(dialect.temperature && settings.temperature !== undefined
      ? { temperature: settings.temperature }
      : {}),
    ...(Object.keys(reasoning).length > 0 ? { reasoning } : {}),
    ...(options.promptCacheKey === undefined
      ? {}
      : { prompt_cache_key: options.promptCacheKey }),
  };
}
