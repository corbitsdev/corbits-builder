// Accumulates one Responses event stream into the assistant Turn, its usage and why it stopped.
// The stream ends on a lifecycle event (`response.completed`, `response.incomplete`, or the
// `response.done` some backends send), not on `[DONE]`.
import {
  asObject,
  asString,
  Fault,
  malformed,
  parseArguments,
  type InferenceDelta,
  type ProviderStream,
} from "@corbits-experimental/core-adapter-kit";
import {
  failure,
  type ContentBlock,
  type Failure,
  type PortOutput,
  type StopReason,
  type TokenUsage,
  type Turn,
} from "@corbits-experimental/core-protocol";
import type { Json } from "../wire.ts";
import { tagSignature, toolNames } from "./request.ts";

type Slot =
  | { type: "text"; text: string }
  | { type: "thinking"; thinking: string; signature?: string }
  | { type: "refusal"; reason: string }
  | { type: "tool_call"; id: string; name: string; json: string }
  // A code-mode script, read into a tool call when its item is done.
  | { type: "script" };

/** Reads a code-mode script into the call it makes, by its wire name. */
export type ScriptReader = (script: string) => {
  name: string;
  arguments: Json;
};

export type ResponsesStreamOptions = {
  readonly provider: string;
  /** The model asked: a turn records it so a reasoning signature is replayed to the same model. */
  readonly model: string;
  readonly tag: string;
  readonly readScript: ScriptReader | undefined;
};

const TERMINAL = new Set([
  "response.completed",
  "response.incomplete",
  "response.done",
]);

const count = (value: unknown): number =>
  typeof value === "number" && value > 0 ? value : 0;

// Error codes a backend puts on `response.failed` or an `error` event, by what a retry would do.
const UNAUTHORIZED = new Set([
  "authentication_error",
  "permission_error",
  "invalid_api_key",
]);
const QUOTA = new Set(["insufficient_quota", "billing_hard_limit_reached"]);
const RATE_LIMITED = new Set(["rate_limit_exceeded", "rate_limit_error"]);
const REJECTED = new Set([
  "invalid_request_error",
  "model_not_found",
  "not_found_error",
]);

/** The failure a mid-stream error object `{ code?, type?, message? }` stands for. */
export function streamFailure(provider: string, error: Json): Failure {
  const [code, kind] = [asString(error["code"]), asString(error["type"])];
  const message = `${provider} stream error: ${asString(error["message"]) || code || kind || "response failed"}`;
  const is = (set: ReadonlySet<string>): boolean =>
    set.has(code) || set.has(kind);
  if (code === "context_length_exceeded" || kind === "context_length_exceeded")
    return failure({ message, code: "context-overflow", retryable: false });
  if (is(UNAUTHORIZED))
    return failure({ message, code: "unauthorized", retryable: false });
  if (is(QUOTA))
    return failure({ message, code: "model-quota", retryable: false });
  if (is(RATE_LIMITED))
    return failure({ message, code: "rate-limited", retryable: true });
  if (is(REJECTED))
    return failure({ message, code: "invalid-request", retryable: false });
  // Overloaded and server errors, and any code not known here, pass on a retry.
  return failure({ message, code: "provider-error", retryable: true });
}

export class ResponsesStream implements ProviderStream {
  private readonly slots = new Map<string, Slot>();
  private wireUsage: Json = {};
  private ended: string | undefined;
  private incomplete = "";
  private readonly emit: (delta: InferenceDelta) => void;
  private readonly options: ResponsesStreamOptions;

  constructor(
    options: ResponsesStreamOptions,
    emit: (delta: InferenceDelta) => void,
  ) {
    this.options = options;
    this.emit = emit;
  }

  push(data: string): boolean {
    if (data === "[DONE]") return false;
    let event: Json;
    try {
      event = asObject(JSON.parse(data));
    } catch {
      throw malformed(this.options.provider, "malformed JSON in an event");
    }
    const type = asString(event["type"]);
    switch (type) {
      case "response.output_text.delta":
        this.text(event);
        break;
      case "response.reasoning_summary_text.delta":
      case "response.reasoning_text.delta":
        this.thinking(event);
        break;
      case "response.refusal.delta": {
        const slot = this.slot(event, { type: "refusal", reason: "" });
        if (slot.type === "refusal") slot.reason += asString(event["delta"]);
        break;
      }
      case "response.output_item.added":
        this.added(asObject(event["item"]));
        break;
      case "response.output_item.done":
        this.done(asObject(event["item"]));
        break;
      case "response.function_call_arguments.delta":
        this.argumentsDelta(event);
        break;
      case "response.function_call_arguments.done":
        this.argumentsWhole(
          asString(event["item_id"]),
          asString(event["arguments"]),
        );
        break;
      case "response.failed": {
        const error = asObject(asObject(event["response"])["error"]);
        throw new Fault(streamFailure(this.options.provider, error));
      }
      case "error":
        throw new Fault(
          streamFailure(
            this.options.provider,
            asObject(event["error"] ?? event),
          ),
        );
      default:
        if (TERMINAL.has(type)) this.end(type, asObject(event["response"]));
      // Lifecycle envelopes and event types newer than this reader carry nothing a turn needs.
    }
    return this.ended === undefined;
  }

  output(): PortOutput<"inference", "complete"> | undefined {
    if (this.ended === undefined) return undefined;
    return {
      turn: this.turn(),
      usage: this.usage(),
      stopReason: this.stopReason(),
    };
  }

  private end(type: string, response: Json): void {
    this.ended = type;
    if (response["usage"] !== undefined)
      this.wireUsage = asObject(response["usage"]);
    if (type === "response.incomplete")
      this.incomplete = asString(
        asObject(response["incomplete_details"])["reason"],
      );
  }

  private stopReason(): StopReason {
    const slots = [...this.slots.values()];
    if (slots.some((slot) => slot.type === "refusal")) return "refusal";
    if (this.incomplete === "content_filter") return "refusal";
    if (this.incomplete !== "") return "max-tokens";
    if (slots.some((slot) => slot.type === "tool_call")) return "tool-use";
    return "end";
  }

  private turn(): Turn {
    const content: ContentBlock[] = [];
    for (const slot of this.slots.values()) {
      if (slot.type === "tool_call") {
        const { id, name, json } = slot;
        content.push({
          type: "tool_call",
          id,
          name,
          arguments: parseArguments(json),
        });
      } else if (slot.type === "text") {
        if (slot.text !== "") content.push(slot);
      } else if (slot.type === "thinking") {
        if (slot.thinking !== "" || slot.signature !== undefined)
          content.push(slot);
      } else if (slot.type === "refusal") {
        if (slot.reason !== "") content.push(slot);
      }
    }
    return {
      role: "assistant",
      content,
      model: this.options.model,
      at: new Date().toISOString(),
    };
  }

  // `input_tokens` counts the whole prompt; its cached share, and on OpenAI its cache writes, are
  // counted apart. A gateway's Anthropic-shaped `cache_creation_tokens` is not known to be a share
  // of the input, so the input keeps it.
  private usage(): TokenUsage {
    const usage = this.wireUsage;
    const input = asObject(usage["input_tokens_details"]);
    const output = asObject(usage["output_tokens_details"]);
    const cached = count(input["cached_tokens"]);
    const writes = input["cache_write_tokens"];
    const written = count(writes);
    return {
      input: Math.max(count(usage["input_tokens"]) - cached - written, 0),
      output: count(usage["output_tokens"]),
      cacheRead: cached,
      cacheWrite:
        writes === undefined ? count(input["cache_creation_tokens"]) : written,
      thinking: count(output["reasoning_tokens"]),
    };
  }

  private slot(event: Json, fresh: Slot): Slot {
    const id = asString(event["item_id"]);
    if (id === "")
      throw malformed(
        this.options.provider,
        `${asString(event["type"])} without item_id`,
      );
    const existing = this.slots.get(id);
    if (existing !== undefined) return existing;
    this.slots.set(id, fresh);
    return fresh;
  }

  private text(event: Json): void {
    const delta = asString(event["delta"]);
    const slot = this.slot(event, { type: "text", text: "" });
    if (slot.type !== "text" || delta === "") return;
    slot.text += delta;
    this.emit({ type: "text", text: delta });
  }

  private thinking(event: Json): void {
    const delta = asString(event["delta"]);
    const slot = this.slot(event, { type: "thinking", thinking: "" });
    if (slot.type !== "thinking" || delta === "") return;
    slot.thinking += delta;
    this.emit({ type: "thinking", thinking: delta });
  }

  private added(item: Json): void {
    const id = asString(item["id"]);
    const kind = asString(item["type"]);
    if (kind === "function_call") {
      const callId = asString(item["call_id"]);
      const wire = asString(item["name"]);
      if (id === "" || callId === "" || wire === "")
        throw malformed(
          this.options.provider,
          "function_call item without id, call_id or name",
        );
      const name = toolNames.decode(wire);
      this.slots.set(id, { type: "tool_call", id: callId, name, json: "" });
      this.emit({ type: "tool_call", id: callId, name, argumentsJson: "" });
      this.argumentsWhole(id, asString(item["arguments"]));
    } else if (kind === "reasoning" && id !== "") {
      // Registered now, so the block keeps its place when only an encrypted blob follows.
      if (!this.slots.has(id))
        this.slots.set(id, { type: "thinking", thinking: "" });
    } else if (
      kind === "custom_tool_call" &&
      this.options.readScript !== undefined &&
      id !== ""
    ) {
      this.slots.set(id, { type: "script" });
    }
  }

  private done(item: Json): void {
    const id = asString(item["id"]);
    const kind = asString(item["type"]);
    if (kind === "reasoning") {
      const encrypted = item["encrypted_content"];
      if (typeof encrypted !== "string") return;
      if (id === "")
        throw malformed(
          this.options.provider,
          "reasoning item with encrypted_content but no id",
        );
      const slot = this.slots.get(id) ?? { type: "thinking", thinking: "" };
      if (slot.type !== "thinking") return;
      slot.signature = tagSignature(this.options.tag, encrypted);
      this.slots.set(id, slot);
    } else if (kind === "function_call") {
      this.argumentsWhole(id, asString(item["arguments"]));
    } else if (kind === "custom_tool_call") {
      this.script(id, item);
    }
  }

  // Code mode: the model wrote a script; the call it makes is the turn's tool call. The call
  // arrives whole, so it opens and carries its arguments in one fragment.
  private script(id: string, item: Json): void {
    const read = this.options.readScript;
    if (read === undefined) return;
    const callId = asString(item["call_id"]);
    const input = item["input"];
    if (id === "" || callId === "" || typeof input !== "string")
      throw malformed(
        this.options.provider,
        "custom_tool_call item without id, call_id or input",
      );
    const call = read(input);
    const name = toolNames.decode(call.name);
    const json = JSON.stringify(call.arguments);
    this.slots.set(id, { type: "tool_call", id: callId, name, json });
    this.emit({ type: "tool_call", id: callId, name, argumentsJson: "" });
    this.emit({ type: "tool_call", id: callId, name, argumentsJson: json });
  }

  private argumentsDelta(event: Json): void {
    const id = asString(event["item_id"]);
    const slot = this.slots.get(id);
    if (slot?.type !== "tool_call")
      throw malformed(
        this.options.provider,
        `arguments for item ${id} that no function_call opened`,
      );
    const delta = asString(event["delta"]);
    if (delta === "") return;
    slot.json += delta;
    this.emit({
      type: "tool_call",
      id: slot.id,
      name: slot.name,
      argumentsJson: delta,
    });
  }

  // A backend that sends a call's arguments only whole, on the item or its done event.
  private argumentsWhole(id: string, json: string): void {
    const slot = this.slots.get(id);
    if (slot?.type !== "tool_call" || slot.json !== "" || json === "") return;
    slot.json = json;
    this.emit({
      type: "tool_call",
      id: slot.id,
      name: slot.name,
      argumentsJson: json,
    });
  }
}
