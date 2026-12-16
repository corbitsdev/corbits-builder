import { createInferenceOpenai } from "@corbits-experimental/core-adapter-inference-openai";
import type { Fetch, OnDelta } from "@corbits-experimental/core-adapter-kit";
import type { Inference, Turn } from "@corbits-experimental/core-protocol";
import { type } from "arktype";
import {
  DEFAULT_FAMILY,
  resolveModelFamily,
  type ModelFamilyProfile,
} from "../families/index.ts";
import type { Model } from "../models.ts";

export type OpenaiInferenceOptions = {
  fetch?: Fetch;
  onDelta?: OnDelta;
};

type LeadingThinkStripper = (text: string, flush: boolean) => string;

const ChunkDelta = type({
  "role?": "string | null",
  "content?": "string | null",
  "tool_calls?": "unknown",
  "reasoning_content?": "string | null",
  "reasoning?": "string | null",
  "thinking?": "string | null",
  "reasoning_text?": "string | null",
});
const ChunkChoice = type({
  "delta?": ChunkDelta,
  "finish_reason?": "string | null",
});
const ChatChunk = type({ choices: ChunkChoice.array() });

const OPENROUTER_TITLE = "Corbits Builder";
const OPEN_THINK = "<think>";
const CLOSE_THINK = "</think>";
const CLOSE_THINK_RE = /<\/think>/i;

/** Gateway-specific HTTP headers derived from the request endpoint URL. */
export function gatewayHeaders(url: string): Record<string, string> {
  if (!URL.canParse(url)) return {};
  const host = new URL(url).hostname.toLowerCase();
  if (host === "openrouter.ai" || host.endsWith(".openrouter.ai")) {
    return { "X-Title": OPENROUTER_TITLE };
  }
  return {};
}

function mergeGatewayHeaders(
  url: string,
  headers: ConstructorParameters<typeof Headers>[0],
): Record<string, string> {
  const existing = new Headers(headers);
  const extra = gatewayHeaders(url);
  for (const [key, value] of Object.entries(extra)) {
    if (!existing.has(key)) existing.set(key, value);
  }
  return Object.fromEntries(existing.entries());
}

function nonEmptyString(value: string | null | undefined): string | undefined {
  return typeof value === "string" && value.length > 0 ? value : undefined;
}

function fallbackReasoningText(
  delta: typeof ChunkDelta.infer,
  profile: ModelFamilyProfile,
): string | undefined {
  if (nonEmptyString(delta.reasoning_content) !== undefined) return undefined;
  const preferred =
    profile.reasoningField === "thinking"
      ? nonEmptyString(delta.thinking)
      : profile.reasoningField === "reasoning"
        ? nonEmptyString(delta.reasoning)
        : undefined;
  if (preferred !== undefined) return preferred;
  const reasoning = nonEmptyString(delta.reasoning);
  if (reasoning !== undefined) {
    // Core's OpenAI adapter uses `reasoning_content ?? reasoning`, so empty/null `reasoning_content` hides `reasoning`.
    return delta.reasoning_content === "" || delta.reasoning_content === null
      ? reasoning
      : undefined;
  }
  return nonEmptyString(delta.thinking) ?? nonEmptyString(delta.reasoning_text);
}

function createLeadingThinkStripper(): LeadingThinkStripper {
  let phase: "start" | "inThink" | "done" = "start";
  let trim = false;
  let buf = "";

  const done = (out: string, trimNext = false): string => {
    buf = "";
    phase = "done";
    trim = trimNext;
    return out;
  };
  const close = (input: string, flush: boolean): string => {
    const i = input.search(CLOSE_THINK_RE);
    if (i !== -1) {
      const rest = input.slice(i + CLOSE_THINK.length).replace(/^[\r\n]+/, "");
      return done(rest, rest === "");
    }
    if (flush) return done("");
    buf = input.slice(-(CLOSE_THINK.length - 1));
    return "";
  };

  return (text, flush) => {
    if (phase === "done") {
      if (!trim) return text;
      const out = text.replace(/^[\r\n]+/, "");
      if (out !== "") trim = false;
      return out;
    }
    if (phase === "inThink") return close(buf + text, flush);
    buf += text;
    const lead = buf.replace(/^[ \t\r\n]+/, "");
    if (lead === "") return flush ? done(buf) : "";
    const low = lead.replace(/[A-Z]/g, (c) => c.toLowerCase());
    if (low.startsWith(OPEN_THINK)) {
      buf = "";
      phase = "inThink";
      return close(lead.slice(OPEN_THINK.length), flush);
    }
    if (low.startsWith(CLOSE_THINK)) {
      const rest = lead.slice(CLOSE_THINK.length).replace(/^[\r\n]+/, "");
      return done(rest, rest === "");
    }
    if (!flush && (OPEN_THINK.startsWith(low) || CLOSE_THINK.startsWith(low)))
      return "";
    return done(buf);
  };
}

function normalizeSsePayload(
  sseData: string,
  profile: ModelFamilyProfile,
  stripLead?: LeadingThinkStripper,
): string {
  if (profile.normalizeSseChunk === false) return sseData;
  let parsed: unknown;
  try {
    parsed = JSON.parse(sseData);
  } catch {
    return sseData;
  }
  if (!ChatChunk.allows(parsed)) return sseData;
  const chunk = parsed;
  const shouldStripNullToolCalls = profile.stripNullToolCalls ?? true;
  let changed = false;
  const choices = chunk.choices.map((choice, idx) => {
    const delta = choice.delta;
    const flush = !stripLead || typeof choice.finish_reason === "string";
    if (!delta) {
      const flushed =
        idx === 0 && flush && stripLead ? stripLead("", true) : "";
      if (flushed === "") return choice;
      changed = true;
      return { ...choice, delta: { content: flushed } };
    }
    const stripRole = delta.role === null;
    const stripToolCalls =
      shouldStripNullToolCalls && delta.tool_calls === null;
    const fallbackReasoning = fallbackReasoningText(delta, profile);
    const raw = typeof delta.content === "string" ? delta.content : undefined;
    const next =
      idx === 0 && (raw !== undefined || (flush && stripLead !== undefined))
        ? (stripLead ?? createLeadingThinkStripper())(raw ?? "", flush)
        : raw;
    const contentChanged = raw !== undefined ? next !== raw : Boolean(next);
    if (
      !stripRole &&
      !stripToolCalls &&
      fallbackReasoning === undefined &&
      !contentChanged
    ) {
      return choice;
    }
    changed = true;
    const { role, tool_calls, ...rest } = delta;
    return {
      ...choice,
      delta: {
        ...rest,
        ...(role !== undefined && role !== null ? { role } : {}),
        ...(tool_calls !== undefined && (!stripToolCalls || tool_calls !== null)
          ? { tool_calls }
          : {}),
        ...(contentChanged ? { content: next } : {}),
        ...(fallbackReasoning !== undefined
          ? { reasoning_content: fallbackReasoning }
          : {}),
      },
    };
  });
  return changed ? JSON.stringify({ ...chunk, choices }) : sseData;
}

/**
 * Normalizes OpenAI-compatible SSE payloads from third-party gateways and self-hosted servers
 * according to the model family profile (stripping null `role`/`tool_calls`, stripping leading
 * `<think>` tags, and mapping reasoning fields to `reasoning_content`).
 */
export function normalizeCompatSse(
  sseData: string,
  profile: ModelFamilyProfile = DEFAULT_FAMILY,
): string {
  return normalizeSsePayload(sseData, profile);
}

function normalizeSseBody(
  body: ReadableStream<Uint8Array>,
  profile: ModelFamilyProfile,
): ReadableStream<Uint8Array> {
  const decoder = new TextDecoder();
  const encoder = new TextEncoder();
  const stripLead = createLeadingThinkStripper();
  let buffer = "";
  return body.pipeThrough(
    new TransformStream<Uint8Array, Uint8Array>({
      transform(chunk, controller) {
        buffer += decoder.decode(chunk, { stream: true });
        const lines = buffer.split("\n");
        buffer = lines.pop() ?? "";
        const out = lines
          .map((line) => {
            const trimmed = line.endsWith("\r") ? line.slice(0, -1) : line;
            if (!trimmed.startsWith("data:")) return line;
            const payload = trimmed.slice("data:".length).trimStart();
            if (payload === "" || payload === "[DONE]") return line;
            return `data: ${normalizeSsePayload(payload, profile, stripLead)}`;
          })
          .join("\n");
        if (out !== "" || lines.length > 0)
          controller.enqueue(encoder.encode(`${out}\n`));
      },
      flush(controller) {
        if (buffer !== "") {
          const trimmed = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
          if (trimmed.startsWith("data:")) {
            const payload = trimmed.slice("data:".length).trimStart();
            controller.enqueue(
              encoder.encode(
                payload === "" || payload === "[DONE]"
                  ? buffer
                  : `data: ${normalizeSsePayload(payload, profile, stripLead)}`,
              ),
            );
          } else {
            controller.enqueue(encoder.encode(buffer));
          }
        }
      },
    }),
  );
}

function stripReplayCitations(turns: Turn[]): Turn[] {
  const hasCitations = turns.some((turn) =>
    turn.content.some((block) => block.type === "citation"),
  );
  if (!hasCitations) return turns;
  return turns.map((turn) => ({
    ...turn,
    content: turn.content.filter((block) => block.type !== "citation"),
  }));
}

function resolveKey(model: Model): string {
  return typeof model.key === "function" ? model.key() : model.key;
}

/**
 * Creates a Core Inference adapter backed by `@corbits-experimental/core-adapter-inference-openai`,
 * adding dynamic key reading, gateway headers, and OpenAI-compatible SSE normalization.
 */
export function createOpenaiInference(
  model: Model,
  options: OpenaiInferenceOptions = {},
): Inference {
  const profile = resolveModelFamily(model.model);
  const baseFetch =
    options.fetch ?? ((url, init) => globalThis.fetch(url, init));
  const compatFetch: Fetch = async (url, init) => {
    const headers = mergeGatewayHeaders(url, init?.headers);
    const response = await baseFetch(url, { ...init, headers });
    if (!response.ok || !response.body || profile.normalizeSseChunk === false)
      return response;
    return new Response(normalizeSseBody(response.body, profile), {
      status: response.status,
      statusText: response.statusText,
      headers: response.headers,
    });
  };

  return {
    complete(input, context, signal) {
      const adapter = createInferenceOpenai({
        apiKey: resolveKey(model),
        baseUrl: model.baseURL,
        defaultModel: model.model,
        fetch: compatFetch,
        ...(options.onDelta ? { onDelta: options.onDelta } : {}),
      });
      const turns = profile.stripReplayCitations
        ? stripReplayCitations(input.turns)
        : input.turns;
      const nextOptions =
        input.options?.maxTokens !== undefined || model.maxTokens === undefined
          ? input.options
          : { ...input.options, maxTokens: model.maxTokens };
      return adapter.complete(
        nextOptions !== undefined
          ? { ...input, turns, options: nextOptions }
          : { ...input, turns },
        context,
        signal,
      );
    },
  };
}
