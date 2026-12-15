import type { Before } from "@corbits-experimental/core";
import {
  failure,
  type ContentBlock,
  type RunState,
  type Turn,
} from "@corbits-experimental/core-protocol";

export const THRASH_WARN_AT = 3;
export const THRASH_HALT_AT = 5;
const THRASH_COMMAND_PREVIEW = 120;
const REPEATED_FAILURE_PREFIX = "[Repeated failure (";
const EXIT_CODE_PATTERN = /^exit code\s+(\d+)\b/i;

type ToolResultBlock = Extract<ContentBlock, { type: "tool_result" }>;

function resultText(block: ToolResultBlock): string {
  return block.content
    .flatMap((part) => (part.type === "text" ? [part.text] : []))
    .join("\n")
    .trim();
}

function turnText(turn: Turn): string {
  return turn.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("\n")
    .trim();
}

function previewOf(text: string): string {
  return text.length > THRASH_COMMAND_PREVIEW
    ? `${text.slice(0, THRASH_COMMAND_PREVIEW)}...`
    : text;
}

/**
 * Pure deterministic thrash detector for `defineAgent({ before })`.
 * Inspects `state.conversation` for consecutive identical failing tool calls since the last
 * user message or successful tool call, returning `{ show }` to steer at `THRASH_WARN_AT`
 * or `{ fail }` to halt at `THRASH_HALT_AT`.
 */
export function detectThrash(state: RunState): Before | undefined {
  const callsById = new Map<
    string,
    { name: string; arguments: Record<string, unknown> }
  >();
  for (const entry of state.conversation) {
    for (const block of entry.turn.content) {
      if (block.type === "tool_call") {
        callsById.set(block.id, {
          name: block.name,
          arguments: block.arguments,
        });
      }
    }
  }

  let lastSignature: string | undefined;
  let lastPreview = "";
  let lastCode: number | undefined;
  let count = 0;

  for (const entry of state.conversation) {
    const { turn } = entry;
    if (turn.role !== "user") continue;

    const results = turn.content.filter(
      (block): block is ToolResultBlock => block.type === "tool_result",
    );
    if (results.length === 0) {
      if (!turnText(turn).startsWith(REPEATED_FAILURE_PREFIX)) {
        lastSignature = undefined;
        lastPreview = "";
        lastCode = undefined;
        count = 0;
      }
      continue;
    }

    for (const result of results) {
      const text = resultText(result);
      const exitMatch = EXIT_CODE_PATTERN.exec(text);
      const exitCode = exitMatch ? Number(exitMatch[1]) : undefined;
      const failed =
        (exitCode !== undefined && exitCode !== 0) || result.isError === true;

      if (!failed) {
        lastSignature = undefined;
        lastPreview = "";
        lastCode = undefined;
        count = 0;
        continue;
      }

      const call = callsById.get(result.callId);
      const shellCommand =
        call?.name === "shell" && typeof call.arguments["command"] === "string"
          ? call.arguments["command"].trim()
          : undefined;
      const codeLabel = exitCode !== undefined ? String(exitCode) : "error";
      const normalized =
        shellCommand ??
        (call
          ? `${call.name}(${JSON.stringify(call.arguments)})`
          : text.slice(0, THRASH_COMMAND_PREVIEW));
      const signature = `${call?.name ?? "tool"}:${codeLabel}:${normalized}`;

      if (signature === lastSignature) {
        count += 1;
      } else {
        lastSignature = signature;
        lastPreview = previewOf(normalized);
        lastCode = exitCode;
        count = 1;
      }
    }
  }

  if (count >= THRASH_HALT_AT) {
    const codeText =
      lastCode !== undefined ? ` with exit code ${String(lastCode)}` : "";
    return {
      fail: failure({
        code: "thrash-halt",
        message: `Paused because the same command failed ${String(count)} times in a row${codeText}: ${lastPreview}. Review the error and send a new direction to continue.`,
        retryable: false,
      }),
    };
  }

  if (count >= THRASH_WARN_AT) {
    const lastTurn = state.conversation.at(-1)?.turn;
    if (
      lastTurn?.role === "user" &&
      turnText(lastTurn).startsWith(REPEATED_FAILURE_PREFIX)
    ) {
      return undefined;
    }
    const codeText =
      lastCode !== undefined ? ` with exit code ${String(lastCode)}` : "";
    return {
      show: `${REPEATED_FAILURE_PREFIX}${String(count)}/${String(THRASH_HALT_AT)}): this exact command failed ${String(count)} times in a row${codeText}. Stop repeating the same command. Diagnose the root cause or try a different approach.]`,
    };
  }

  return undefined;
}
