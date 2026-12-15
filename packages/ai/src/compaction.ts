import type { Compactor } from "@corbits-experimental/core";
import type {
  ContentBlock,
  TokenUsage,
  Turn,
} from "@corbits-experimental/core-protocol";
import type { Model } from "./models.ts";

export const COMPACTOR = "builder/keep-recent";
export const RULES_HEADING = "## The person's rules for this project";
// Over-counts real tokens, leaving room for the system prompt and tool definitions.
const CHARS_PER_TOKEN = 3.5;
// Compact once a prompt fills this share of the window's room for input...
const COMPACT_AT = 0.75;
// ...down to this share, so compactions stay far apart and prompt caches stay warm.
const KEPT_SHARE = 0.5;
// Opening turn may take at most this share of the compaction budget, leaving the rest for recent turns.
const OPENING_SHARE = 0.45;
const BLOCK_OVERHEAD = 28;
// Older tool output and command text longer than this become a note.
const KEEP_CHARS = 600;
const REASONING_TURNS = 2;
const DEFAULT_KEEP_TURNS = 4;
const LEFT_OUT =
  "[Earlier turns of this conversation were left out to fit the model's context.";
const TRUNCATED = "\n\n[Truncated to fit the model's context.]";
const MAX_SUMMARY_CHARS = 2400;
const SUMMARY_ITEM_CHARS = 160;
const SUMMARY_MAX_ITEMS = 8;
const DECISION_PATTERN =
  /\b(decid\w*|decision|approv\w*|reject\w*|answer\w*|chose|chosen|choose|prefer\w*|agreed|confirmed|rule)\b/i;
const SAVE_FILE_PATTERN = /\bbuilder\s+files\s+save\s+([^\n|;&]+)/g;
const DECISION_CMD_PATTERN =
  /\bbuilder\s+(question|rules|plan|approve|decide)\b/;
const EXIT_CODE_PATTERN = /^exit code\s+(\d+)\b/i;

type ToolCallBlock = Extract<ContentBlock, { type: "tool_call" }>;
type ToolResultBlock = Extract<ContentBlock, { type: "tool_result" }>;

function compactText(raw: string, maxChars = SUMMARY_ITEM_CHARS): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

function pushUnique(
  list: string[],
  value: string,
  limit = SUMMARY_MAX_ITEMS,
): void {
  const trimmed = value.trim();
  if (trimmed === "" || list.length >= limit || list.includes(trimmed)) return;
  list.push(trimmed);
}

function toolResultText(block: ToolResultBlock): string {
  return block.content
    .flatMap((item) => (item.type === "text" ? [item.text] : []))
    .join("\n")
    .trim();
}

function firstBodyLine(resultText: string): string {
  const lines = resultText
    .split("\n")
    .map((line) => line.trim())
    .filter((line) => line !== "" && !EXIT_CODE_PATTERN.test(line));
  return lines[0] ?? "";
}

type SummaryBuckets = {
  userMessages: string[];
  savedFiles: string[];
  failedCommands: string[];
  decisions: string[];
};

function collectCalls(
  dropped: readonly Turn[],
  savedFiles: string[],
): Map<string, string> {
  const callsById = new Map<string, string>();
  for (const turn of dropped) {
    for (const block of turn.content) {
      if (block.type !== "tool_call") continue;
      const command =
        typeof block.arguments["command"] === "string"
          ? block.arguments["command"].trim()
          : "";
      if (command === "") continue;
      callsById.set(block.id, command);
      for (const match of command.matchAll(SAVE_FILE_PATTERN)) {
        const target = match[1]?.trim() ?? "";
        if (target !== "") pushUnique(savedFiles, compactText(target, 120), 10);
      }
    }
  }
  return callsById;
}

function collectToolResult(
  block: ToolResultBlock,
  callsById: ReadonlyMap<string, string>,
  buckets: SummaryBuckets,
): void {
  const resultText = toolResultText(block);
  const command = callsById.get(block.callId);
  const exitMatch = EXIT_CODE_PATTERN.exec(resultText);
  const exitCode = exitMatch ? Number(exitMatch[1]) : undefined;
  const body = firstBodyLine(resultText);

  if ((exitCode !== undefined && exitCode !== 0) || block.isError) {
    const codeLabel =
      exitCode !== undefined ? `exit ${String(exitCode)}` : "error";
    const entry = command
      ? `${compactText(command, 90)} (${codeLabel}${body !== "" ? `: ${compactText(body, 60)}` : ""})`
      : compactText(resultText, 120);
    pushUnique(buckets.failedCommands, entry);
    return;
  }

  if (command && DECISION_CMD_PATTERN.test(command)) {
    const entry =
      body !== ""
        ? `${compactText(command, 70)} -> ${compactText(body, 80)}`
        : compactText(command, 120);
    pushUnique(buckets.decisions, entry);
  }
}

function collectUserTurn(
  turn: Turn,
  callsById: ReadonlyMap<string, string>,
  buckets: SummaryBuckets,
): void {
  for (const block of turn.content) {
    if (block.type === "tool_result") {
      collectToolResult(block, callsById, buckets);
      continue;
    }
    if (block.type !== "text") continue;
    const text = block.text.trim();
    if (
      text === "" ||
      text.startsWith(LEFT_OUT) ||
      text.startsWith(RULES_HEADING)
    )
      continue;
    const snippet = compactText(text);
    pushUnique(buckets.userMessages, snippet, 6);
    if (DECISION_PATTERN.test(text)) pushUnique(buckets.decisions, snippet);
  }
}

function collectAssistantTurn(turn: Turn, buckets: SummaryBuckets): void {
  for (const block of turn.content) {
    if (block.type !== "text") continue;
    for (const line of block.text.split("\n")) {
      const trimmed = line.trim();
      if (trimmed !== "" && DECISION_PATTERN.test(trimmed))
        pushUnique(buckets.decisions, compactText(trimmed));
    }
  }
}

function formatSummary(buckets: SummaryBuckets, maxChars: number): string {
  const sections: string[] = [];
  if (buckets.userMessages.length > 0)
    sections.push(
      `User goals/messages:\n${buckets.userMessages.map((item) => `- ${item}`).join("\n")}`,
    );
  if (buckets.savedFiles.length > 0)
    sections.push(
      `Saved files:\n${buckets.savedFiles.map((item) => `- ${item}`).join("\n")}`,
    );
  if (buckets.failedCommands.length > 0)
    sections.push(
      `Failed commands:\n${buckets.failedCommands.map((item) => `- ${item}`).join("\n")}`,
    );
  if (buckets.decisions.length > 0)
    sections.push(
      `Decisions and answers:\n${buckets.decisions.map((item) => `- ${item}`).join("\n")}`,
    );

  if (sections.length === 0) return "";
  const openTag = "<compaction-summary>\n";
  const closeTag = "\n</compaction-summary>";
  const body = sections.join("\n\n");
  const full = `${openTag}${body}${closeTag}`;
  if (full.length <= maxChars) return full;
  const keep = Math.max(0, maxChars - openTag.length - closeTag.length - 3);
  return `${openTag}${body.slice(0, keep).trimEnd()}...${closeTag}`;
}

/** Extracts a deterministic, compact XML summary from dropped turns without an extra model call. */
export function summarizeDropped(
  dropped: readonly Turn[],
  maxChars = MAX_SUMMARY_CHARS,
): string {
  if (dropped.length === 0 || maxChars < 80) return "";
  const buckets: SummaryBuckets = {
    userMessages: [],
    savedFiles: [],
    failedCommands: [],
    decisions: [],
  };
  const callsById = collectCalls(dropped, buckets.savedFiles);
  for (const turn of dropped) {
    if (turn.role === "user") collectUserTurn(turn, callsById, buckets);
    else if (turn.role === "assistant") collectAssistantTurn(turn, buckets);
  }
  return formatSummary(buckets, maxChars);
}

const estimate = (turns: readonly Turn[]) =>
  Math.ceil(
    turns.reduce((sum, turn) => sum + JSON.stringify(turn).length, 0) /
      CHARS_PER_TOKEN,
  );

/** Total input tokens of a model call (uncached input plus cache read and cache write). */
export function promptTokens(_provider: string, usage: TokenUsage): number {
  return usage.input + usage.cacheRead + usage.cacheWrite;
}

/** The tokens a prompt may take: the window less what the model may write. */
function roomOf(model: Model): number | undefined {
  if (model.contextWindow === undefined) return undefined;
  const reserved = model.maxTokens ?? 0;
  return model.contextWindow <= reserved
    ? undefined
    : model.contextWindow - reserved;
}

/** Token threshold at which Core should trigger compaction for this model, or undefined if unknown. */
export function compactAtTokens(model: Model): number | undefined {
  const room = roomOf(model);
  if (room === undefined) return undefined;
  const threshold = Math.floor(room * COMPACT_AT);
  return threshold > 0 ? threshold : undefined;
}

function pickHead(
  opening: Turn,
  withBaseNote: Turn,
  withNote: Turn,
  budget: number,
): Turn {
  if (!Number.isFinite(budget) || estimate([withNote]) <= budget)
    return withNote;
  if (estimate([withBaseNote]) <= budget) return withBaseNote;
  return opening;
}

function capOpening(opening: Turn, budget: number): Turn {
  if (!Number.isFinite(budget)) return opening;
  const maxChars = Math.max(
    0,
    Math.floor(budget * OPENING_SHARE * CHARS_PER_TOKEN) - 256,
  );
  if (JSON.stringify(opening).length <= maxChars + 64) return opening;
  let remaining = maxChars;
  const content: ContentBlock[] = [];
  for (const block of opening.content) {
    if (remaining <= 0) break;
    const size = JSON.stringify(block).length;
    if (size <= remaining) {
      content.push(block);
      remaining -= size;
      continue;
    }
    if (block.type !== "text") continue;
    const keep = remaining - BLOCK_OVERHEAD - TRUNCATED.length;
    if (keep > 0) {
      content.push({
        type: "text",
        text: `${block.text.slice(0, keep)}${TRUNCATED}`,
      });
    }
    remaining = 0;
  }
  return {
    ...opening,
    content:
      content.length > 0 ? content : [{ type: "text", text: TRUNCATED.trim() }],
  };
}

const isReasoning = (block: ContentBlock) =>
  block.type === "thinking" || block.type === "redacted_thinking";

const withoutReasoning = (turn: Turn): Turn => ({
  ...turn,
  content: turn.content.filter((block) => !isReasoning(block)),
});

function shortenCall(block: ToolCallBlock): ToolCallBlock {
  const args: [string, unknown][] = Object.entries(block.arguments).map(
    ([key, value]) =>
      typeof value === "string" && value.length > KEEP_CHARS
        ? [
            key,
            `[${String(value.length)} characters, left out to fit the context]`,
          ]
        : [key, value],
  );
  return { ...block, arguments: Object.fromEntries(args) };
}

function shortenResult(block: ToolResultBlock): ToolResultBlock {
  return {
    ...block,
    content: block.content.map((item) =>
      item.type === "text" && item.text.length > KEEP_CHARS
        ? {
            ...item,
            text: `[${String(item.text.length)} characters of output, left out to fit the context. Run the command again to see it.]`,
          }
        : item,
    ),
  };
}

function trimTurn(turn: Turn): Turn {
  return {
    ...turn,
    content: turn.content.flatMap((block): ContentBlock[] => {
      if (isReasoning(block)) return [];
      if (block.type === "tool_call") return [shortenCall(block)];
      if (block.type === "tool_result") return [shortenResult(block)];
      return [block];
    }),
  };
}

function fitTailToBudget(tail: Turn[], maxTailChars: number): Turn[] {
  const charsOf = (turns: readonly Turn[]) =>
    turns.reduce((sum, turn) => sum + JSON.stringify(turn).length, 0);
  if (charsOf(tail) <= maxTailChars) return tail;

  let current = tail.map((turn) => trimTurn(turn));
  if (charsOf(current) <= maxTailChars) return current;

  const excess = charsOf(current) - maxTailChars;
  let totalText = 0;
  let textCount = 0;
  for (const turn of current) {
    for (const block of turn.content) {
      if (block.type === "text" && block.text.length > TRUNCATED.length) {
        totalText += block.text.length;
        textCount += 1;
      }
    }
  }

  if (totalText > 0) {
    const targetText = Math.max(
      0,
      totalText - excess - textCount * TRUNCATED.length,
    );
    const ratio = targetText / totalText;
    current = current.map((turn) => ({
      ...turn,
      content: turn.content.map((block) => {
        if (block.type !== "text" || block.text.length <= TRUNCATED.length)
          return block;
        const keep = Math.floor(block.text.length * ratio);
        const shortened = `${block.text.slice(0, keep)}${TRUNCATED}`;
        return shortened.length < block.text.length
          ? { ...block, text: shortened }
          : block;
      }),
    }));
  }

  // Never leave an orphaned leading tool_result turn whose tool_call turn was dropped.
  const hasToolResult = (turn: Turn) =>
    turn.content.some((block) => block.type === "tool_result");
  while (current.length > 0 && charsOf(current) > maxTailChars) {
    current = current.slice(1);
    while (current[0] && hasToolResult(current[0])) {
      current = current.slice(1);
    }
  }
  return current;
}

/**
 * Pure Core `Compactor` that keeps the opening turn (refreshed with the person's current rules),
 * trims or drops older turns to fit the model's context budget, and attaches a deterministic
 * `<compaction-summary>` of dropped turns. Core keeps the newest `keep` turns verbatim and
 * preserves the full original turns in the event log.
 */
export function keepRecent(
  model: Model,
  rules: () => string = () => "",
  options?: { keep?: number },
): Compactor {
  const room = roomOf(model);
  const keep = options?.keep ?? DEFAULT_KEEP_TURNS;
  return {
    name: COMPACTOR,
    keep,
    summarize(turns: readonly Turn[]): Turn[] {
      const [first, ...rest] = turns;
      if (!first) return [];
      const budget =
        room === undefined ? Infinity : Math.floor(room * KEPT_SHARE);
      const ours = (block: ContentBlock) =>
        block.type === "text" &&
        (block.text.startsWith(LEFT_OUT) ||
          block.text.startsWith(RULES_HEADING));
      const current = rules();
      const opening = capOpening(
        {
          ...first,
          content: [
            ...(current === ""
              ? []
              : [{ type: "text" as const, text: `${current}\n\n` }]),
            ...first.content.filter(
              (block) =>
                !ours(block) &&
                block.type !== "tool_call" &&
                block.type !== "tool_result",
            ),
          ],
        },
        budget,
      );

      let used = estimate([opening]);
      let assistants = 0;
      let trimmed = 0;
      const kept = rest
        .toReversed()
        .map((turn) => {
          const recent =
            turn.role === "assistant" && assistants++ < REASONING_TURNS
              ? turn
              : withoutReasoning(turn);
          const cost = estimate([recent]);
          if (trimmed === 0 && used + cost <= budget) {
            used += cost;
            return recent;
          }
          trimmed += 1;
          const short = trimTurn(turn);
          used += estimate([short]);
          return short;
        })
        .toReversed();

      let cut = 0;
      while (used > budget) {
        const next = kept.findIndex(
          (turn, index) => index > cut && turn.role === "assistant",
        );
        if (next === -1) break;
        used -= estimate(kept.slice(cut, next));
        cut = next;
      }

      // Ensure no tool_call in kept[cut..] is left without its tool_result, and no tool_result without its call.
      const baseNote = `${LEFT_OUT} Your workspace and filed work are unchanged.]`;
      const maxSummaryChars = Number.isFinite(budget)
        ? Math.min(
            MAX_SUMMARY_CHARS,
            Math.max(
              0,
              Math.floor((budget - estimate([opening])) * CHARS_PER_TOKEN) -
                baseNote.length -
                128,
            ),
          )
        : MAX_SUMMARY_CHARS;
      const dropped = cut > 0 ? rest.slice(0, cut) : [];
      const summary =
        dropped.length > 0 ? summarizeDropped(dropped, maxSummaryChars) : "";
      const note = summary !== "" ? `${baseNote}\n\n${summary}` : baseNote;
      const withNote: Turn =
        cut === 0
          ? opening
          : {
              ...opening,
              content: [...opening.content, { type: "text", text: note }],
            };
      const withBaseNote: Turn =
        cut === 0
          ? opening
          : {
              ...opening,
              content: [...opening.content, { type: "text", text: baseNote }],
            };
      const head = pickHead(opening, withBaseNote, withNote, budget);

      let tail = kept.slice(cut);
      if (Number.isFinite(budget)) {
        const maxTailChars = Math.max(
          0,
          Math.floor(budget * CHARS_PER_TOKEN) - JSON.stringify(head).length,
        );
        tail = fitTailToBudget(tail, maxTailChars);
      }
      // Drop any trailing assistant turn that has open tool_calls whose results were dropped or not in range.
      while (tail.length > 0) {
        const last = tail.at(-1);
        if (
          last?.role === "assistant" &&
          last.content.some((block) => block.type === "tool_call")
        ) {
          tail = tail.slice(0, -1);
          continue;
        }
        break;
      }
      return [head, ...tail];
    },
  };
}
