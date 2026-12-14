// Accumulates one Gemini `streamGenerateContent` SSE stream into the assistant Turn, its usage and
// why it stopped. Gemini sends each chunk as a whole GenerateContentResponse and ends the stream
// by closing it; the chunk that carries `finishReason` makes the turn whole.
import {
  asObject,
  asString,
  Fault,
  malformed,
  providerFailure,
  type InferenceDelta,
  type ProviderStream,
} from "@corbits-experimental/core-adapter-kit";
import type {
  ContentBlock,
  PortOutput,
  StopReason,
  TokenUsage,
  Turn,
} from "@corbits-experimental/core-protocol";
import type { Json } from "../../wire.ts";
import { toolNames } from "./request.ts";

const count = (value: unknown): number =>
  typeof value === "number" && value > 0 ? value : 0;

const REFUSED = new Set([
  "SAFETY",
  "RECITATION",
  "BLOCKLIST",
  "PROHIBITED_CONTENT",
  "SPII",
  "IMAGE_SAFETY",
]);

type TextBlock = Extract<ContentBlock, { type: "text" }>;
type ThinkingBlock = Extract<ContentBlock, { type: "thinking" }>;
type Block =
  | TextBlock
  | ThinkingBlock
  | Extract<ContentBlock, { type: "tool_call" }>
  | Extract<ContentBlock, { type: "refusal" }>;

export class GeminiStream implements ProviderStream {
  private readonly blocks: Block[] = [];
  private wireUsage: Json = {};
  private finish: string | undefined;
  private blocked: string | undefined;
  private model: string;
  private readonly emit: (delta: InferenceDelta) => void;

  constructor(model: string, emit: (delta: InferenceDelta) => void) {
    this.model = model;
    this.emit = emit;
  }

  push(data: string): boolean {
    let chunk: Json;
    try {
      chunk = asObject(JSON.parse(data));
    } catch {
      throw malformed("google", "malformed JSON in a chunk");
    }
    if (chunk["error"] !== undefined) {
      const error = asObject(chunk["error"]);
      const status =
        typeof error["code"] === "number" ? error["code"] : undefined;
      const named = { ...error, type: asString(error["status"]) };
      throw new Fault(providerFailure("google", status, named));
    }
    this.model = asString(chunk["modelVersion"]) || this.model;
    if (chunk["usageMetadata"] !== undefined)
      this.wireUsage = asObject(chunk["usageMetadata"]);
    const feedback = asObject(chunk["promptFeedback"]);
    if (typeof feedback["blockReason"] === "string") {
      this.blocked = feedback["blockReason"];
      this.finish = feedback["blockReason"];
    }
    const candidates = Array.isArray(chunk["candidates"])
      ? chunk["candidates"]
      : [];
    const candidate = asObject(candidates[0]);
    const parts = asObject(candidate["content"])["parts"];
    if (Array.isArray(parts))
      for (const part of parts) this.part(asObject(part));
    if (typeof candidate["finishReason"] === "string")
      this.finish = candidate["finishReason"];
    return true;
  }

  output(): PortOutput<"inference", "complete"> | undefined {
    if (this.finish === undefined) return undefined;
    const content: ContentBlock[] = this.blocks.filter(
      (block) =>
        block.type !== "text" ||
        block.text !== "" ||
        block.signature !== undefined,
    );
    if (REFUSED.has(this.finish) || this.blocked !== undefined) {
      content.push({
        type: "refusal",
        reason: `blocked: ${this.blocked ?? this.finish}`,
      });
    }
    const turn: Turn = {
      role: "assistant",
      content,
      model: this.model,
      at: new Date().toISOString(),
    };
    return { turn, usage: this.usage(), stopReason: this.stopReason() };
  }

  private stopReason(): StopReason {
    if (this.blocked !== undefined || REFUSED.has(this.finish ?? ""))
      return "refusal";
    if (this.finish === "MAX_TOKENS") return "max-tokens";
    if (this.blocks.some((block) => block.type === "tool_call"))
      return "tool-use";
    return "end";
  }

  // promptTokenCount includes the cached tokens, counted apart here; candidatesTokenCount leaves
  // out the thoughts, which `output` includes.
  private usage(): TokenUsage {
    const usage = this.wireUsage;
    const cached = count(usage["cachedContentTokenCount"]);
    const thinking = count(usage["thoughtsTokenCount"]);
    return {
      input: Math.max(count(usage["promptTokenCount"]) - cached, 0),
      output: count(usage["candidatesTokenCount"]) + thinking,
      cacheRead: cached,
      cacheWrite: 0,
      thinking,
    };
  }

  private part(part: Json): void {
    const signature =
      typeof part["thoughtSignature"] === "string"
        ? part["thoughtSignature"]
        : undefined;
    const call = asObject(part["functionCall"]);
    if (part["functionCall"] !== undefined) {
      this.call(call, signature);
      return;
    }
    if (typeof part["text"] !== "string") return;
    const text = part["text"];
    const last = this.blocks.at(-1);
    if (part["thought"] === true) {
      const block =
        last?.type === "thinking" && last.signature === undefined
          ? last
          : this.open<ThinkingBlock>({ type: "thinking", thinking: "" });
      block.thinking += text;
      if (text !== "") this.emit({ type: "thinking", thinking: text });
      if (signature !== undefined) block.signature = signature;
      return;
    }
    // A signature alone, on an empty part, signs the block before it.
    if (
      text === "" &&
      signature !== undefined &&
      last !== undefined &&
      last.type !== "refusal"
    ) {
      last.signature = signature;
      return;
    }
    const block =
      last?.type === "text" && last.signature === undefined
        ? last
        : this.open<TextBlock>({ type: "text", text: "" });
    block.text += text;
    if (text !== "") this.emit({ type: "text", text });
    if (signature !== undefined) block.signature = signature;
  }

  // Gemini delivers a call whole, and only recent models give it an id; one is minted otherwise
  // so two calls of one reply stay two calls.
  private call(call: Json, signature: string | undefined): void {
    const name = toolNames.decode(asString(call["name"]));
    const id = asString(call["id"]) || `call_${crypto.randomUUID()}`;
    const args = asObject(call["args"]);
    this.open({
      type: "tool_call",
      id,
      name,
      arguments: args,
      ...(signature === undefined ? {} : { signature }),
    });
    this.emit({ type: "tool_call", id, name, argumentsJson: "" });
    this.emit({
      type: "tool_call",
      id,
      name,
      argumentsJson: JSON.stringify(args),
    });
  }

  private open<B extends Block>(block: B): B {
    this.blocks.push(block);
    return block;
  }
}
