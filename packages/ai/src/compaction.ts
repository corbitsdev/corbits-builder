import type { Compactor, ContentBlock, ConversationTurn, ReactorDirector, TokenUsage } from "@intx/types/runtime";
import type { Model } from "./models.ts";

export const COMPACTOR = "builder/keep-recent";
export const RULES_HEADING = "## The person's rules for this project";
const OVERFLOW = "context_overflow";
// Over-counts real tokens, which leaves room for the system prompt and the tool definitions.
const CHARS_PER_TOKEN = 3.5;
// Compact once a prompt fills this share of the window's room for input...
const COMPACT_AT = 0.75;
// ...down to this share, so compactions stay far apart and the provider's prompt cache stays warm.
const KEPT_SHARE = 0.5;
// Opening turn may take at most this share of the compaction budget, leaving the rest for recent turns.
const OPENING_SHARE = 0.45;
const BLOCK_OVERHEAD = 28;
// Minimum budget (tokens) on repeated context_overflow so the opening turn envelope + notice always fit.
const MIN_OVERFLOW_BUDGET = 32;
// Older tool output and command text longer than this become a note.
const KEEP_CHARS = 600;
const REASONING_TURNS = 2;
const LEFT_OUT = "[Earlier turns of this conversation were left out to fit the model's context.";
const TRUNCATED = "\n\n[Truncated to fit the model's context.]";
const MAX_SUMMARY_CHARS = 2400;
const SUMMARY_ITEM_CHARS = 160;
const SUMMARY_MAX_ITEMS = 8;
const DECISION_PATTERN = /\b(decid\w*|decision|approv\w*|reject\w*|answer\w*|chose|chosen|choose|prefer\w*|agreed|confirmed|rule)\b/i;
const SAVE_FILE_PATTERN = /\bbuilder\s+files\s+save\s+([^\n|;&]+)/g;
const DECISION_CMD_PATTERN = /\bbuilder\s+(question|rules|plan|approve|decide)\b/;
const EXIT_CODE_PATTERN = /^exit code\s+(\d+)\b/i;

function compactText(raw: string, maxChars = SUMMARY_ITEM_CHARS): string {
  const clean = raw.replace(/\s+/g, " ").trim();
  if (clean.length <= maxChars) return clean;
  return `${clean.slice(0, Math.max(0, maxChars - 3)).trimEnd()}...`;
}

function pushUnique(list: string[], value: string, limit = SUMMARY_MAX_ITEMS): void {
  const trimmed = value.trim();
  if (trimmed === "" || list.length >= limit || list.includes(trimmed)) return;
  list.push(trimmed);
}

function toolResultText(block: ToolResult): string {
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

function collectCalls(dropped: readonly ConversationTurn[], savedFiles: string[]): Map<string, string> {
  const callsById = new Map<string, string>();
  for (const turn of dropped) {
    for (const block of turn.content) {
      if (block.type !== "tool_call") continue;
      const command = typeof block.arguments["command"] === "string" ? block.arguments["command"].trim() : "";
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

function collectToolResult(block: ToolResult, callsById: ReadonlyMap<string, string>, buckets: SummaryBuckets): void {
  const resultText = toolResultText(block);
  const command = callsById.get(block.callId);
  const exitMatch = EXIT_CODE_PATTERN.exec(resultText);
  const exitCode = exitMatch ? Number(exitMatch[1]) : undefined;
  const body = firstBodyLine(resultText);

  if ((exitCode !== undefined && exitCode !== 0) || block.isError) {
    const codeLabel = exitCode !== undefined ? `exit ${String(exitCode)}` : "error";
    const entry = command
      ? `${compactText(command, 90)} (${codeLabel}${body !== "" ? `: ${compactText(body, 60)}` : ""})`
      : compactText(resultText, 120);
    pushUnique(buckets.failedCommands, entry);
    return;
  }

  if (command && DECISION_CMD_PATTERN.test(command)) {
    const entry = body !== "" ? `${compactText(command, 70)} -> ${compactText(body, 80)}` : compactText(command, 120);
    pushUnique(buckets.decisions, entry);
  }
}

function collectUserTurn(turn: ConversationTurn, callsById: ReadonlyMap<string, string>, buckets: SummaryBuckets): void {
  for (const block of turn.content) {
    if (block.type === "tool_result") {
      collectToolResult(block, callsById, buckets);
      continue;
    }
    if (block.type !== "text") continue;
    const text = block.text.trim();
    if (text === "" || text.startsWith(LEFT_OUT) || text.startsWith(RULES_HEADING)) continue;
    const snippet = compactText(text);
    pushUnique(buckets.userMessages, snippet, 6);
    if (DECISION_PATTERN.test(text)) pushUnique(buckets.decisions, snippet);
  }
}

function collectAssistantTurn(turn: ConversationTurn, buckets: SummaryBuckets): void {
  for (const block of turn.content) {
    if (block.type !== "text") continue;
    for (const line of block.text.split("\n")) {
      const trimmed = line.trim();
      if (trimmed !== "" && DECISION_PATTERN.test(trimmed)) pushUnique(buckets.decisions, compactText(trimmed));
    }
  }
}

function formatSummary(buckets: SummaryBuckets, maxChars: number): string {
  const sections: string[] = [];
  if (buckets.userMessages.length > 0) sections.push(`User goals/messages:\n${buckets.userMessages.map((item) => `- ${item}`).join("\n")}`);
  if (buckets.savedFiles.length > 0) sections.push(`Saved files:\n${buckets.savedFiles.map((item) => `- ${item}`).join("\n")}`);
  if (buckets.failedCommands.length > 0) sections.push(`Failed commands:\n${buckets.failedCommands.map((item) => `- ${item}`).join("\n")}`);
  if (buckets.decisions.length > 0) sections.push(`Decisions and answers:\n${buckets.decisions.map((item) => `- ${item}`).join("\n")}`);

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
export function summarizeDropped(dropped: readonly ConversationTurn[], maxChars = MAX_SUMMARY_CHARS): string {
  if (dropped.length === 0 || maxChars < 80) return "";
  const buckets: SummaryBuckets = { userMessages: [], savedFiles: [], failedCommands: [], decisions: [] };
  const callsById = collectCalls(dropped, buckets.savedFiles);
  for (const turn of dropped) {
    if (turn.role === "user") collectUserTurn(turn, callsById, buckets);
    else if (turn.role === "assistant") collectAssistantTurn(turn, buckets);
  }
  return formatSummary(buckets, maxChars);
}

function pickHead(opening: ConversationTurn, withBaseNote: ConversationTurn, withNote: ConversationTurn, budget: number): ConversationTurn {
  if (!Number.isFinite(budget) || estimate([withNote]) <= budget) return withNote;
  if (estimate([withBaseNote]) <= budget) return withBaseNote;
  return opening;
}

function capOpening(opening: ConversationTurn, budget: number): ConversationTurn {
  if (!Number.isFinite(budget)) return opening;
  const maxChars = Math.max(0, Math.floor(budget * OPENING_SHARE * CHARS_PER_TOKEN) - 256);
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
      content.push({ type: "text", text: `${block.text.slice(0, keep)}${TRUNCATED}` });
    }
    remaining = 0;
  }
  return { ...opening, content: content.length > 0 ? content : [{ type: "text", text: TRUNCATED.trim() }] };
}

type ToolCall = Extract<ContentBlock, { type: "tool_call" }>;
type ToolResult = Extract<ContentBlock, { type: "tool_result" }>;

const estimate = (turns: readonly ConversationTurn[]) =>
  Math.ceil(turns.reduce((sum, turn) => sum + JSON.stringify(turn).length, 0) / CHARS_PER_TOKEN);

/** The input of the model's last call. These adapters count the cached part inside input too. */
export function promptTokens(provider: string, usage: TokenUsage): number {
  if (provider === "openai-compatible" || provider === "google-genai") return usage.input;
  return usage.input + usage.cacheRead + usage.cacheWrite;
}

/** The tokens a prompt may take: the window less what the model may write. */
const roomOf = (model: Model) => {
  if (model.contextWindow === undefined) return undefined;
  const reserved = model.maxTokens ?? 0;
  return model.contextWindow <= reserved ? undefined : model.contextWindow - reserved;
};

const isReasoning = (block: ContentBlock) => block.type === "thinking" || block.type === "redacted_thinking";

const withoutReasoning = (turn: ConversationTurn): ConversationTurn => ({
  ...turn,
  content: turn.content.filter((block) => !isReasoning(block)),
});

function shortenCall(block: ToolCall): ToolCall {
  const args: [string, unknown][] = Object.entries(block.arguments).map(([key, value]) =>
    typeof value === "string" && value.length > KEEP_CHARS ? [key, `[${String(value.length)} characters, left out to fit the context]`] : [key, value],
  );
  return { ...block, arguments: Object.fromEntries(args) };
}

function shortenResult(block: ToolResult): ToolResult {
  return {
    ...block,
    content: block.content.map((item) =>
      item.type === "text" && item.text.length > KEEP_CHARS
        ? { ...item, text: `[${String(item.text.length)} characters of output, left out to fit the context. Run the command again to see it.]` }
        : item,
    ),
  };
}

function trim(turn: ConversationTurn): ConversationTurn {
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

function fitTailToBudget(tail: ConversationTurn[], maxTailChars: number): ConversationTurn[] {
  const charsOf = (turns: readonly ConversationTurn[]) => turns.reduce((sum, turn) => sum + JSON.stringify(turn).length, 0);
  if (charsOf(tail) <= maxTailChars) return tail;

  let current = tail.map((turn) => trim(turn));
  if (charsOf(current) <= maxTailChars) return current;

  const excess = charsOf(current) - maxTailChars;
  const textBlocks: { turnIdx: number; blockIdx: number; length: number }[] = [];
  let totalText = 0;
  for (let t = 0; t < current.length; t++) {
    const turn = current[t];
    if (!turn) continue;
    for (let b = 0; b < turn.content.length; b++) {
      const block = turn.content[b];
      if (block?.type === "text" && block.text.length > TRUNCATED.length) {
        textBlocks.push({ turnIdx: t, blockIdx: b, length: block.text.length });
        totalText += block.text.length;
      }
    }
  }

  if (totalText > 0) {
    const targetText = Math.max(0, totalText - excess - textBlocks.length * TRUNCATED.length);
    const ratio = targetText / totalText;
    current = current.map((turn) => ({
      ...turn,
      content: turn.content.map((block) => {
        if (block.type !== "text" || block.text.length <= TRUNCATED.length) return block;
        const keep = Math.floor(block.text.length * ratio);
        const shortened = `${block.text.slice(0, keep)}${TRUNCATED}`;
        return shortened.length < block.text.length ? { ...block, text: shortened } : block;
      }),
    }));
  }

  // If JSON/tool overhead or short blocks still exceed the budget, drop oldest turns from tail,
  // never leaving an orphaned leading tool_result turn whose tool_call turn was dropped.
  const hasToolResult = (turn: ConversationTurn) => turn.content.some((block) => block.type === "tool_result");
  while (current.length > 0 && charsOf(current) > maxTailChars) {
    current = current.slice(1);
    while (current[0] && hasToolResult(current[0])) {
      current = current.slice(1);
    }
  }
  return current;
}

/**
 * Keeps the first message (the assignment, or the person's first words) and the newest turns whole.
 * Older turns lose their reasoning and long command text and output. If that is still too long, the
 * oldest turns go, cut before an assistant turn so each tool result keeps its call. The conversation
 * as it was before is saved beside it, so nothing is lost. What it keeps starts with `rules`, the
 * person's rules as they stand now, so they outlive the turns that set them while the system prompt
 * stays fixed for the provider's cache.
 */
export function keepRecent(model: Model, rules: () => string = () => ""): Compactor {
  const room = roomOf(model);
  return {
    name: COMPACTOR,
    version: "1",
    apply: async (turns, { trigger }) => {
      const before = estimate(turns);
      const fits = room === undefined ? Infinity : Math.floor(room * KEPT_SHARE);
      // A window the provider refused is smaller than the profile says, so keep half of what was sent.
      const budget = trigger.endsWith(OVERFLOW) ? Math.min(fits, Math.max(MIN_OVERFLOW_BUDGET, Math.floor(before * KEPT_SHARE))) : fits;
      const [first, ...rest] = turns;
      if (!first) throw new Error("Nothing to compact: the conversation is empty.");
      // An earlier compaction's rules give way to the rules as they stand now.
      const ours = (block: ContentBlock) => block.type === "text" && (block.text.startsWith(LEFT_OUT) || block.text.startsWith(RULES_HEADING));
      const current = rules();
      const opening = capOpening(
        {
          ...first,
          // Some adapters join a turn's text blocks with nothing between them.
          content: [...(current === "" ? [] : [{ type: "text" as const, text: `${current}\n\n` }]), ...first.content.filter((block) => !ours(block))],
        },
        budget,
      );

      let used = estimate([opening]);
      let assistants = 0;
      let trimmed = 0;
      const kept = rest
        .toReversed()
        .map((turn) => {
          const recent = turn.role === "assistant" && assistants++ < REASONING_TURNS ? turn : withoutReasoning(turn);
          const cost = estimate([recent]);
          if (trimmed === 0 && used + cost <= budget) {
            used += cost;
            return recent;
          }
          trimmed += 1;
          const short = trim(turn);
          used += estimate([short]);
          return short;
        })
        .toReversed();

      let cut = 0;
      while (used > budget) {
        const next = kept.findIndex((turn, index) => index > cut && turn.role === "assistant");
        if (next === -1) break;
        used -= estimate(kept.slice(cut, next));
        cut = next;
      }

      const saved = `compacted-${String(Date.now())}.json`;
      const baseNote = `${LEFT_OUT} Your workspace and filed work are unchanged.]`;
      const maxSummaryChars = Number.isFinite(budget)
        ? Math.min(MAX_SUMMARY_CHARS, Math.max(0, Math.floor((budget - estimate([opening])) * CHARS_PER_TOKEN) - baseNote.length - 128))
        : MAX_SUMMARY_CHARS;
      const summary = cut > 0 ? summarizeDropped(rest.slice(0, cut), maxSummaryChars) : "";
      const note = summary !== "" ? `${baseNote}\n\n${summary}` : baseNote;
      const withNote = cut === 0 ? opening : { ...opening, content: [...opening.content, { type: "text" as const, text: note }] };
      const withBaseNote = cut === 0 ? opening : { ...opening, content: [...opening.content, { type: "text" as const, text: baseNote }] };
      const head = pickHead(opening, withBaseNote, withNote, budget);
      let tail = kept.slice(cut);
      if (Number.isFinite(budget)) {
        const maxTailChars = Math.max(0, Math.floor(budget * CHARS_PER_TOKEN) - JSON.stringify(head).length);
        tail = fitTailToBudget(tail, maxTailChars);
      }
      const output = [head, ...tail];
      return {
        output,
        record: {
          strategy: COMPACTOR,
          version: "1",
          parameters: { budget, charsPerToken: CHARS_PER_TOKEN, keepChars: KEEP_CHARS },
          reason: trigger,
          decisions: { trimmedTurns: trimmed, leftOutTurns: cut, tokensBefore: before, tokensAfter: estimate(output), saved },
        },
        blobs: [{ key: saved, bytes: new TextEncoder().encode(JSON.stringify(turns)), contentType: "application/json" }],
      };
    },
  };
}

/**
 * Compacts before the model is called again once the last prompt filled most of the window, and
 * once after the provider refuses a prompt as too long. Without a window it compacts only then.
 */
export function compacting(inner: ReactorDirector, model: Model): ReactorDirector {
  const room = roomOf(model);
  let compacted = false;
  return {
    async decide(event, state, caps) {
      if (event.type === "inference.done" || event.type === "message.received") compacted = false;
      if (event.type === "inference.error" && event.error.category === OVERFLOW && !compacted) {
        compacted = true;
        return [caps.checkpoint("context-overflow"), caps.compact(COMPACTOR, OVERFLOW)];
      }
      const actions = await inner.decide(event, state, caps);
      const infers = (Array.isArray(actions) ? actions : [actions]).some((action) => action.type === "infer");
      const prompt = state.lastCycleUsage ? promptTokens(model.provider, state.lastCycleUsage) : 0;
      if (compacted || !infers || room === undefined || prompt <= room * COMPACT_AT) return actions;
      compacted = true;
      return [caps.checkpoint("compact"), caps.compact(COMPACTOR, `prompt of ${String(prompt)} tokens in a room of ${String(room)}`)];
    },
  };
}
