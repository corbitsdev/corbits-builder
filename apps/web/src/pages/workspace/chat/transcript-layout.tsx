import { wording } from "../../../config.ts";
import { DOCUMENT_LINK, Markdown } from "@corbits-builder/plugin-ui/markdown";
import type { ConversationPart } from "@corbits/react-ui";
import {
  attachedFiles,
  EXISTING_CODE_LEAD,
  BUILDER_NOTE_LEAD,
  IMPORTED_PROJECT_LEAD,
  type AskedQuestion,
  type ConversationQuestion,
} from "@corbits-builder/schemas/conversation";
import { proseSegments, type NamedDocument } from "../collaboration.ts";
import { screenWords } from "../roles.ts";
import { visibleTurnParts, type TranscriptTurn } from "./visible-chat.ts";

function documentHref(id: string): string {
  return `${DOCUMENT_LINK}${encodeURIComponent(id).replace(/[()]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)}`;
}

/** One Markdown pass with document names as links, so a name inside a list keeps the list whole. */
export function ChatProse({
  text,
  documents,
  onOpenDocument,
  isAnimating,
}: {
  text: string;
  documents: readonly NamedDocument[];
  onOpenDocument?: ((id: string) => void) | undefined;
  isAnimating?: boolean | undefined;
}) {
  if (onOpenDocument === undefined)
    return <Markdown source={text} isAnimating={isAnimating} />;
  const linked = (prose: string) =>
    proseSegments(prose, documents)
      .map((segment) =>
        segment.kind === "text"
          ? segment.text
          : `[${segment.title.replace(/[[\]]/g, "")}](${documentHref(segment.id)})`,
      )
      .join("");
  const source = text
    .split(/(`[^`\n]+`)/)
    .map((piece, index) => {
      if (index % 2 === 0) return linked(piece);
      const named = proseSegments(piece.slice(1, -1).trim(), documents);
      const only = named.length === 1 ? named[0] : undefined;
      return only?.kind === "document" ? linked(only.title) : piece;
    })
    .join("");
  return (
    <Markdown
      source={source}
      openDocument={onOpenDocument}
      isAnimating={isAnimating}
    />
  );
}

export type ThreadCard = {
  kind: "questions";
  at: number;
  question: ConversationQuestion;
};

export type ThreadItem =
  | { kind: "turn"; turn: TranscriptTurn; index: number }
  | ThreadCard;

export type ThreadSection =
  | { kind: "person"; turn: TranscriptTurn; index: number }
  | {
      kind: "coordinator";
      turns: { turn: TranscriptTurn; index: number }[];
      cards: ThreadCard[];
    };

function questionTime(question: ConversationQuestion): number {
  const iso =
    question.status === "answered" && question.answeredAt !== undefined
      ? question.answeredAt
      : question.at;
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? Number.POSITIVE_INFINITY : parsed;
}

export function threadItems(
  turns: readonly TranscriptTurn[],
  questions: readonly ConversationQuestion[],
): ThreadItem[] {
  const placed: ThreadCard[] = questions
    .filter((question) => question.status !== "open")
    .map((question): ThreadCard => ({
      kind: "questions",
      at: questionTime(question),
      question,
    }))
    .sort((left, right) => left.at - right.at);
  const items: ThreadItem[] = [];
  let next = 0;
  const placeBefore = (at: number) => {
    for (; next < placed.length; next += 1) {
      const entry = placed[next];
      if (entry === undefined || entry.at >= at) break;
      items.push(entry);
    }
  };
  turns.forEach((turn, index) => {
    placeBefore(turn.at < 0 ? Number.POSITIVE_INFINITY : turn.at);
    items.push({ kind: "turn", turn, index });
  });
  items.push(...placed.slice(next));
  return items;
}

export function threadSections(items: readonly ThreadItem[]): ThreadSection[] {
  const sections: ThreadSection[] = [];
  let open: Extract<ThreadSection, { kind: "coordinator" }> | null = null;
  for (const item of items) {
    if (item.kind === "turn" && item.turn.role === "person") {
      sections.push({ kind: "person", turn: item.turn, index: item.index });
      open = null;
      continue;
    }
    if (open === null) {
      open = { kind: "coordinator", turns: [], cards: [] };
      sections.push(open);
    }
    if (item.kind !== "turn") {
      open.cards.push(item);
      if (item.kind === "questions" && item.question.status === "answered")
        open = null;
      continue;
    }
    open.turns.push({ turn: item.turn, index: item.index });
  }
  return sections;
}

export const shownParts = (turn: TranscriptTurn) =>
  visibleTurnParts(turn).filter((part) => part.kind !== "tool-trace");

export function askedLabel(asked: AskedQuestion): string {
  if (!("plugin" in asked))
    return asked.questions[0]?.header ?? wording.questions.title;
  return (
    screenWords(asked.plugin, asked.action)?.label(asked.input) ??
    wording.questions.title
  );
}

export const wordsOf = (parts: readonly ConversationPart[]) =>
  parts
    .flatMap((part) => (part.kind === "text" ? [part.text] : []))
    .join("\n\n")
    .trim();

export function builderNoteLine(text: string): string | undefined {
  if (!text.startsWith(BUILDER_NOTE_LEAD)) return undefined;
  return text.slice(BUILDER_NOTE_LEAD.length).split("\n\n", 1)[0];
}

// The requests Builder opens a project with on the person's behalf, each with the divider shown for it.
const OPENINGS = [
  { lead: IMPORTED_PROJECT_LEAD, divider: wording.projectImported },
  { lead: EXISTING_CODE_LEAD, divider: wording.projectFromCode },
];

/**
 * The message that opens an imported project or one made from existing code: the divider shown for
 * it, and what the person wrote themselves. A line naming attached files comes before Builder's own
 * request or between it and their words.
 */
export function projectOpening(
  text: string,
): { divider: string; prompt: string } | undefined {
  const { words } = attachedFiles(text);
  const opening = OPENINGS.find(({ lead }) => words.startsWith(lead));
  return (
    opening && {
      divider: opening.divider,
      prompt: attachedFiles(words.slice(opening.lead.length).trim()).words,
    }
  );
}
