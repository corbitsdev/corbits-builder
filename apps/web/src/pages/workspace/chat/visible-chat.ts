import { type } from "arktype";
import { wording } from "../../../config.ts";
import type { ConversationPart } from "@corbits/react-ui";
import { attachedFiles } from "@corbits-builder/schemas/conversation";
import { readJson } from "../../../lib/json.ts";

const JsonContainer = type("object");

const INTERNAL = [
  /\b[a-z][a-z0-9]*(?:_[a-z0-9]+){1,}\b/,
  /\brun_[A-Za-z0-9_-]+\b/,
  /\bsb-[a-z0-9]{6,}\b/i,
  /\bartifact-[a-z0-9][a-z0-9_-]*/i,
  /\b[0-9a-f]{64}\b/i,
  /\bassignmentReady\b(?:\s*[:=]\s*(?:true|false))?/,
  /\brevisions?\b\s*[#:=]?\s*(?:"[^"]+"|'[^']+'|\d+|\d{4}-\d{2}-\d{2}[Tt][\d:.zZ+-]+)/,
  /\b(?:eventCount|toolCallId|partialArguments|deliverableId|artifactId|projectId|correlationId|runId)\b(?:\s*[:=]\s*(?:"[^"]+"|'[^']+'|\S+))?/,
  // "blocker" is also a plain word a person reads; only its labeled form is bookkeeping.
  /\bblockers?\s*[:=]\s*(?:"[^"]+"|'[^']+'|\S+)/,
];

const INTERNAL_GLOBAL = INTERNAL.map(
  (pattern) => new RegExp(pattern.source, "gi"),
);

// A label like "kind problem_brief" or "artifact artifact-1" goes whole, not just its value.
const LABEL_BEFORE_INTERNAL = new RegExp(
  `\\b(?:kind|artifact|version)\\b\\s*[:=]?\\s*(?:${INTERNAL.map((pattern) => pattern.source).join("|")})(?:\\s+v\\d+)?`,
  "gi",
);

// Markdown structure a line opens with: kept as written so lists, quotes, and
// headings still render as structure rather than run together as prose.
const LINE_MARKER = /^(\s*(?:[-*+]|\d+[.)])\s+|\s*#{1,6}\s+|\s*>\s?)/;

const FUNCTION_WORDS = new Set([
  "a",
  "an",
  "the",
  "to",
  "of",
  "for",
  "and",
  "or",
  "i",
  "is",
  "it",
  "that",
  "this",
  "on",
  "in",
  "with",
  "from",
  "be",
  "was",
  "were",
  "am",
  "are",
  "as",
  "at",
  "by",
  "if",
  "so",
  "we",
  "you",
  "your",
  "our",
  "not",
  "but",
  "its",
  "can",
  "will",
]);

const OPERATOR_WORDS = new Set([
  "specialist",
  "run",
  "revision",
  "revisions",
  "status",
  "tool",
  "event",
  "assignment",
  "blocker",
  "artifact",
  "project",
  "hash",
  "sha",
  "workflow",
  "native",
  "deployed",
  "pending",
  "payload",
  "message",
]);

const hasInternal = (text: string) =>
  INTERNAL.some((pattern) => pattern.test(text));

/** Drop JSON values. A status object is not a sentence. */
function stripJson(text: string): string {
  let out = "";
  for (let index = 0; index < text.length; index += 1) {
    const char = text[index] ?? "";
    if (char !== "{" && char !== "[") {
      out += char;
      continue;
    }
    const close = char === "{" ? "}" : "]";
    let depth = 0;
    let inString = false;
    let escape = false;
    let end = -1;
    for (let cursor = index; cursor < text.length; cursor += 1) {
      const current = text[cursor] ?? "";
      if (inString) {
        if (escape) escape = false;
        else if (current === "\\") escape = true;
        else if (current === '"') inString = false;
        continue;
      }
      if (current === '"') {
        inString = true;
        continue;
      }
      if (current === "{" || current === "[") depth += 1;
      else if (current === "}" || current === "]") {
        depth -= 1;
        if (depth === 0) {
          end = current === close ? cursor + 1 : -1;
          break;
        }
      }
    }
    if (
      end !== -1 &&
      readJson(text.slice(index, end), JsonContainer) !== null
    ) {
      index = end - 1;
      continue;
    }
    out += char;
  }
  return out;
}

function scrubSentence(sentence: string): string | null {
  const trimmed = sentence.trim();
  if (trimmed.length === 0) return null;
  if (!hasInternal(trimmed)) return trimmed;
  let stripped = trimmed
    .replace(/\([^()]*\)/g, (group) => (hasInternal(group) ? "" : group))
    .replace(LABEL_BEFORE_INTERNAL, " ");
  for (const pattern of INTERNAL_GLOBAL)
    stripped = stripped.replace(pattern, " ");
  const cleaned = stripped
    .replace(/\s+([,.;:!?])/g, "$1")
    .replace(/([,.;:]){2,}/g, "$1")
    .replace(/\(\s*\)/g, "")
    .replace(/\s{2,}/g, " ")
    .replace(/^[,:;.\-–—\s]+/, "")
    .replace(/[,:;]\s*$/, "")
    .trim();
  if (cleaned.length === 0 || hasInternal(cleaned)) return null;
  const words = (cleaned.match(/[A-Za-z][A-Za-z']*/g) ?? []).filter(
    (word) => !FUNCTION_WORDS.has(word.toLowerCase()),
  );
  if (
    words.length < 2 ||
    words.every((word) => OPERATOR_WORDS.has(word.toLowerCase()))
  )
    return null;
  return cleaned;
}

/**
 * Assistant text for the transcript. Person text is not passed here: their
 * own words stay as they wrote them.
 */
export function visibleChatText(text: string): string {
  // Drop internal fences, JSON blobs, parentheticals naming bookkeeping (before inline code is cut),
  // and inline code spans naming bookkeeping.
  const withoutFences = text.replace(/```[^\n]*\n?[\s\S]*?```/g, (block) =>
    hasInternal(block) ? "" : block,
  );
  const source = stripJson(withoutFences)
    .replace(/[ \t]*\([^()\n]*\)/g, (group) =>
      hasInternal(group) ? "" : group,
    )
    .replace(/`[^`\n]+`/g, (span) => (hasInternal(span) ? "" : span));

  const kept: string[] = [];
  for (const block of source.split(/(```[^\n]*\n[\s\S]*?```)/)) {
    if (block.startsWith("```")) {
      kept.push(block.trim());
      continue;
    }
    for (const paragraph of block.split(/\n{2,}/)) {
      const lines: string[] = [];
      for (const line of paragraph.split("\n")) {
        const marker = LINE_MARKER.exec(line)?.[0] ?? "";
        const sentences = line
          .slice(marker.length)
          .split(/(?<=[.!?])\s+/)
          .map((sentence) => scrubSentence(sentence))
          .filter((sentence): sentence is string => sentence !== null);
        if (sentences.length > 0) lines.push(`${marker}${sentences.join(" ")}`);
      }
      if (lines.length > 0) kept.push(lines.join("\n"));
    }
  }

  const prose = kept
    .join("\n\n")
    .replace(/(\S)[ \t]{2,}/g, "$1 ")
    .trim();
  if (prose.length > 0) return prose;
  if (
    /\b(?:blocked|blocker|blockers|failed|failure|error)\b/i.test(text) ||
    /"isError"\s*:\s*true/.test(text)
  )
    return wording.message.stepFailed;
  if (/\bassignmentReady\b[^.\n]{0,80}\btrue\b/.test(text))
    return wording.message.specialistReady;
  if (/\bassignmentReady\b[^.\n]{0,80}\bfalse\b/.test(text))
    return wording.message.specialistNotReady;
  return "";
}

export type TranscriptTurn = {
  role: "person" | "assistant";
  text: string;
  at: number;
  /** A turn's thinking and tool work, kept while this session saw it. Omitted turns are text only. */
  parts?: readonly ConversationPart[];
  /** The live turn while its message run is still going. */
  streaming?: boolean;
  /** The person's words on their way to the server, not yet received. */
  sending?: boolean;
};

export function turnItemId(turn: TranscriptTurn, index: number): string {
  return `${turn.role}:${String(turn.at)}:${String(index)}`;
}

/**
 * Each committed reply with its thinking and tool work before its text: what this session watched
 * the coordinator do wins, and a reply from before it has its saved calls. A turn that already
 * carries its parts, or has none known, stays as it is.
 */
export function withSteps(
  turns: readonly TranscriptTurn[],
  watched: ReadonlyMap<number, readonly ConversationPart[]>,
  saved: ReadonlyMap<number, readonly ConversationPart[]>,
): TranscriptTurn[] {
  return turns.map((turn) => {
    if (turn.parts !== undefined || turn.role !== "assistant") return turn;
    const steps = watched.get(turn.at) ?? saved.get(turn.at);
    return steps === undefined
      ? turn
      : {
          ...turn,
          parts: [...steps, { kind: "text" as const, text: turn.text }],
        };
  });
}

/** The turns, then the live reply the mirror has not committed yet, while there is one. */
export function withLiveTurn(
  turns: TranscriptTurn[],
  live: {
    readonly text: string;
    readonly parts: readonly ConversationPart[];
  } | null,
  streaming: boolean,
): TranscriptTurn[] {
  return live === null
    ? turns
    : [
        ...turns,
        {
          role: "assistant" as const,
          text: live.text,
          at: -1,
          parts: live.parts,
          streaming,
        },
      ];
}

/**
 * The person's latest turn, as the conversation engine names it, once this session has sent one.
 * The engine treats the first id as history and every later change as a send: it pins that turn
 * and reserves space under it. A turn loaded from the mirror is not a send. Passing it pins the old
 * message and the reserve grows without a bound.
 */
export function sentItemId(
  turns: readonly TranscriptTurn[],
  sentHere: boolean,
): string | undefined {
  if (!sentHere) return undefined;
  return turns.reduce<string | undefined>((found, turn, index) => {
    return turn.role === "person" ? turnItemId(turn, index) : found;
  }, undefined);
}

export function turnLabel(turn: {
  readonly role: "person" | "assistant";
}): string {
  return turn.role === "person"
    ? wording.speaker.you
    : wording.speaker.coordinator;
}

/**
 * Parts the transcript may render. Tool and reasoning frames stay on the turn for devtools; their
 * text is not copied into the body. Reasoning is not shown at all: while the coordinator thinks,
 * the turn shows one quiet thinking line, so no thought appears and then goes.
 */
export function visibleTurnParts(turn: {
  readonly role: "person" | "assistant";
  readonly text: string;
  readonly parts?: readonly ConversationPart[] | undefined;
}): readonly ConversationPart[] {
  if (turn.role === "person" && turn.parts === undefined) {
    const { names, words } = attachedFiles(turn.text);
    return [
      ...names.map((name) => ({ kind: "file" as const, name, mediaType: "" })),
      ...(words.length === 0 ? [] : [{ kind: "text" as const, text: words }]),
    ];
  }
  const parts =
    turn.parts ??
    (turn.text.length === 0
      ? []
      : [{ kind: "text" as const, text: turn.text }]);
  if (turn.role === "person") return parts;
  const visible: ConversationPart[] = [];
  for (const part of parts) {
    if (part.kind === "reasoning") continue;
    if (part.kind !== "text") {
      visible.push(part);
      continue;
    }
    const text = visibleChatText(part.text);
    if (text.length > 0) visible.push({ kind: "text", text });
  }
  return visible;
}
