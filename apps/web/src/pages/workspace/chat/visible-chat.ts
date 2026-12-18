import { type } from "arktype";
import type { ProjectArtifact } from "../../../api/types.ts";
import { wording } from "../../../config.ts";
import type { ConversationPart } from "@corbits/react-ui";
import {
  attachedFiles,
  type QuestionAnswer,
} from "@corbits-builder/schemas/conversation";
import { readJson } from "../../../lib/json.ts";

/** An attached file as the thread shows it: its name, and where its picture is served when it has one. */
export type AttachedFile = {
  readonly name: string;
  readonly mediaType: string;
  readonly url?: string;
};

/**
 * Finds an attached file by artifact id among the project's filed materials. Returns undefined when
 * none matches. Given when it was named, a picture filed later under the same name is not the one
 * meant, so the file keeps no picture.
 */
export type FileLookup = (id: string, at?: number) => AttachedFile | undefined;

const JsonContainer = type("object");
const IMAGE_NAME = /\.(?:png|jpe?g|webp|gif)$/i;
const URL_PATTERN = /https?:\/\/(?:[^\s<>()[\]`"']|\([^\s<>()[\]`"']*\))+/gi;
const TRAILING_URL_PUNCTUATION = /[.,;:!?]+$/;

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
  "director",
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

/** Shield http(s) URLs from bookkeeping scrubbing so query parameters like utm_source survive. */
function maskUrls(text: string): {
  masked: string;
  restore: (value: string) => string;
} {
  const urls: string[] = [];
  let marker = "\uE000";
  while (text.includes(marker)) marker += "\uE000";
  const close = "\uE001";
  const masked = text.replace(URL_PATTERN, (match) => {
    const trailing = TRAILING_URL_PUNCTUATION.exec(match)?.[0] ?? "";
    const url = trailing.length > 0 ? match.slice(0, -trailing.length) : match;
    const index = urls.length;
    urls.push(url);
    return `${marker}${index}${close}${trailing}`;
  });
  if (urls.length === 0) return { masked: text, restore: (value) => value };
  const pattern = new RegExp(`${marker}(\\d+)${close}`, "g");
  return {
    masked,
    restore: (value) =>
      value.replace(pattern, (match, index: string) => {
        const original = urls[Number(index)];
        return original ?? match;
      }),
  };
}

/** Drop JSON values. A status object is not a sentence. */
function stripJson(text: string): string {
  const matchEnd = new Int32Array(text.length);
  matchEnd.fill(-1);
  const stack: number[] = [];
  let inString = false;
  let escape = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? "";
    if (stack.length > 0 && inString) {
      if (escape) escape = false;
      else if (ch === "\\") escape = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (stack.length > 0 && ch === '"') {
      inString = true;
      continue;
    }
    if (ch === "{" || ch === "[") {
      stack.push(i);
    } else if (ch === "}" || ch === "]") {
      const openIdx = stack.pop();
      if (openIdx !== undefined) {
        const openCh = text[openIdx];
        if ((openCh === "{" && ch === "}") || (openCh === "[" && ch === "]")) {
          matchEnd[openIdx] = i + 1;
        }
      }
    }
  }

  const chunks: string[] = [];
  let cursor = 0;
  for (let index = 0; index < text.length; index += 1) {
    const end = matchEnd[index] ?? -1;
    if (end === -1) continue;
    if (readJson(text.slice(index, end), JsonContainer) !== null) {
      if (index > cursor) chunks.push(text.slice(cursor, index));
      cursor = end;
    }
    // Skip past the entire matched bracket range whether it parsed or failed
    // so deeply nested invalid brackets cannot trigger quadratic JSON.parse slices.
    index = end - 1;
  }
  if (cursor < text.length) chunks.push(text.slice(cursor));
  return chunks.join("");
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
  // Drop internal fences, JSON blobs outside fences, parentheticals naming bookkeeping
  // (before inline code is cut), and inline code spans naming bookkeeping.
  const kept: string[] = [];
  for (const block of text.split(/(```[^\n]*\n?[\s\S]*?```)/)) {
    if (block.startsWith("```")) {
      if (!hasInternal(block)) kept.push(block.trim());
      continue;
    }
    const { masked, restore } = maskUrls(stripJson(block));
    const cleanedBlock = masked
      .replace(/[ \t]*\([^()\n]*\)/g, (group) =>
        hasInternal(group) ? "" : group,
      )
      .replace(/`[^`\n]+`/g, (span) => (hasInternal(span) ? "" : span));
    for (const paragraph of cleanedBlock.split(/\n{2,}/)) {
      const lines: string[] = [];
      for (const line of paragraph.split("\n")) {
        const marker = LINE_MARKER.exec(line)?.[0] ?? "";
        const sentences = line
          .slice(marker.length)
          .split(/(?<=[.!?])\s+/)
          .map((sentence) => scrubSentence(sentence))
          .filter((sentence): sentence is string => sentence !== null);
        if (sentences.length > 0)
          lines.push(restore(`${marker}${sentences.join(" ")}`));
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
    return wording.message.directorReady;
  if (/\bassignmentReady\b[^.\n]{0,80}\bfalse\b/.test(text))
    return wording.message.directorNotReady;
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

function attachedTile(item: ProjectArtifact, at?: number): AttachedFile {
  const { materialUrl } = item;
  // The media type is left to the name, as the chat's own file parts leave it.
  return materialUrl !== undefined &&
    IMAGE_NAME.test(item.title) &&
    (at === undefined || at >= Date.parse(item.filedAt))
    ? { name: item.title, mediaType: "", url: materialUrl }
    : { name: item.title, mediaType: "" };
}

export function materialFiles(
  artifacts: readonly ProjectArtifact[],
): FileLookup {
  const byId = new Map<string, ProjectArtifact>();
  for (const item of artifacts) {
    if (item.materialUrl !== undefined) byId.set(item.artifactId, item);
  }
  return (id, at) => {
    const item = byId.get(id);
    return item === undefined ? undefined : attachedTile(item, at);
  };
}

function isAttachmentOnlyAnswers(
  answers: Readonly<Record<string, readonly string[]>>,
): boolean {
  const values = Object.values(answers);
  return (
    values.length > 0 &&
    values.every(
      (picked) => picked.length === 1 && picked[0] === wording.attach.alone,
    )
  );
}

/** Resolves attached file tiles and suppressed attachment-only placeholder text for a settled answer card. */
export function settledAnswerFiles(
  answer: QuestionAnswer,
  fileOf?: FileLookup,
  at?: number,
): { readonly files: readonly AttachedFile[]; readonly reply?: string } {
  if (!("attachments" in answer) || answer.attachments === undefined)
    return { files: [] };
  const files = answer.attachments.flatMap((id) => {
    const matched = fileOf?.(id, at);
    return matched === undefined ? [] : [matched];
  });
  if (files.length === 0) return { files: [] };
  const alone = "answers" in answer && isAttachmentOnlyAnswers(answer.answers);
  return alone ? { files, reply: "" } : { files };
}

/**
 * Committed turns with their attached pictures. A removed file's name can be used again, so a turn
 * from before the current file was filed keeps its plain tile, as does one that names a file twice.
 */
export function withMaterialImages(
  turns: readonly TranscriptTurn[],
  artifacts: readonly ProjectArtifact[],
): TranscriptTurn[] {
  const byTitle = new Map<string, ProjectArtifact>();
  for (const item of artifacts) {
    if (item.materialUrl !== undefined) byTitle.set(item.title, item);
  }
  return turns.map((turn) => {
    if (turn.role !== "person" || turn.parts !== undefined) return turn;
    const { names } = attachedFiles(turn.text);
    if (names.length === 0) return turn;
    const parts = visibleTurnParts(turn).map((part) => {
      if (part.kind !== "file") return part;
      const item = byTitle.get(part.name);
      const matched =
        item === undefined ? undefined : attachedTile(item, turn.at);
      return matched?.url !== undefined &&
        names.indexOf(part.name) === names.lastIndexOf(part.name)
        ? { ...part, url: matched.url }
        : part;
    });
    return { ...turn, parts };
  });
}
