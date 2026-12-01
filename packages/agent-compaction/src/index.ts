import type {
  Compactor,
  ContentBlock,
  ConversationTurn,
  StrategyBlob,
} from "@intx/types/runtime";

export const TRIM_HISTORY_COMPACTOR = "@corbits-builder/trim-history";

// Old tool arguments and results longer than this are replaced by a note. Never keep a clipped
// opening: a coder read its own clipped writes as broken files and spent a whole turn rewriting.
const KEEP_CHARS = 600;

function elideValue(value: unknown): unknown {
  if (typeof value === "string") {
    if (value.length <= KEEP_CHARS) return value;
    return `[${value.length} characters written; the file holds them, not kept after compaction]`;
  }
  if (Array.isArray(value)) return value.map(elideValue);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, item]) => [key, elideValue(item)]),
    );
  }
  return value;
}

function textOf(blocks: readonly ContentBlock[]): string {
  return blocks
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
}

// A trimmed result is saved where read_file finds it, as the size cap's are; asking for a rerun
// cost the coder a whole check-app. The key carries the turn's time because a provider such as
// Gemini numbers calls from 0 in every response, so call ids repeat within one conversation.
function trimBlock(
  block: ContentBlock,
  timestamp: number,
  blobs: StrategyBlob[],
): ContentBlock[] {
  if (block.type === "thinking" || block.type === "redacted_thinking") {
    return [];
  }
  if (block.type === "tool_call") {
    return [
      {
        ...block,
        arguments: elideValue(block.arguments) as typeof block.arguments,
      },
    ];
  }
  if (block.type === "tool_result") {
    const isLong = (item: (typeof block.content)[number]) =>
      item.type === "text" && item.text.length > KEEP_CHARS;
    if (!block.content.some(isLong)) return [block];
    const text = textOf(block.content);
    const key = `trimmed-${timestamp}-${block.callId}`;
    blobs.push({
      key,
      bytes: new TextEncoder().encode(text),
      contentType: "text/plain",
    });
    const note = `[${text.length} characters of an earlier result, not kept after compaction; read_file tool-output:///${key} returns it]`;
    return [
      {
        ...block,
        content: block.content.map((item) => {
          if (item.type === "text" && isLong(item))
            return { ...item, text: note };
          return item;
        }),
      },
    ];
  }
  return [block];
}

// Provider token counts on overflow against prompt characters: 3.9 chars/token for the coder, 4.9
// for the coordinator. Those counts include system prompt and tools, so 3.5 overestimates history.
const CHARS_PER_TOKEN = 3.5;
// Compacted history fills half the input room, leaving room to grow before the next compaction.
const KEPT_SHARE = 0.5;
// Keep reasoning only on the newest assistant turns; older reasoning blocks bloat context.
const REASONING_TURNS = 2;

function estimateTokens(turns: readonly ConversationTurn[]): number {
  return Math.ceil(
    turns.reduce((sum, turn) => sum + JSON.stringify(turn).length, 0) /
      CHARS_PER_TOKEN,
  );
}

function withoutReasoning(turn: ConversationTurn): ConversationTurn {
  return {
    ...turn,
    content: turn.content.filter(
      (block) =>
        block.type !== "thinking" && block.type !== "redacted_thinking",
    ),
  };
}

/**
 * Keeps the task and the newest turns that fit in half of inputTokens (context window less
 * completion reserve), with reasoning only on the last two assistant turns. Older tool arguments
 * and results are replaced with notes pointing at saved blobs.
 */
export function trimHistory(inputTokens: number): Compactor {
  const budget = Math.floor(inputTokens * KEPT_SHARE);
  return {
    name: TRIM_HISTORY_COMPACTOR,
    version: "4",
    apply: async (turns: ConversationTurn[]) => {
      let used = estimateTokens(turns.slice(0, 1));
      let assistantTurns = 0;
      let trimmedTurns = 0;
      const blobs: StrategyBlob[] = [];
      const recentFirst = turns
        .slice(1)
        .reverse()
        .map((turn) => {
          let recent: ConversationTurn;
          if (turn.role === "assistant" && assistantTurns++ < REASONING_TURNS) {
            recent = turn;
          } else {
            recent = withoutReasoning(turn);
          }
          const cost = estimateTokens([recent]);
          if (trimmedTurns === 0 && used + cost <= budget) {
            used += cost;
            return recent;
          }
          trimmedTurns += 1;
          return {
            ...turn,
            content: turn.content.flatMap((block) =>
              trimBlock(block, turn.timestamp, blobs),
            ),
          };
        });
      const output = [...turns.slice(0, 1), ...recentFirst.reverse()];
      return {
        output,
        record: {
          strategy: TRIM_HISTORY_COMPACTOR,
          version: "4",
          parameters: {
            budget,
            charsPerToken: CHARS_PER_TOKEN,
            keepChars: KEEP_CHARS,
          },
          reason: "context",
          decisions: {
            trimmedTurns,
            savedResults: blobs.length,
            tokensBefore: estimateTokens(turns),
            tokensAfter: estimateTokens(output),
          },
        },
        blobs,
      };
    },
  };
}

export type CycleUsage = { input: number; cacheRead: number };

/** Returns a compaction reason when last cycle input usage exceeds limit, or undefined. */
export function compactionTriggerReason(
  lastCycleUsage: CycleUsage | null | undefined,
  limit: number,
): string | undefined {
  if (!lastCycleUsage) return undefined;
  const input = lastCycleUsage.input + lastCycleUsage.cacheRead;
  if (input <= limit) return undefined;
  return `input ${input} > ${limit}`;
}

/** A pluggable compaction policy passed into an agent director. */
export type CompactionPolicy = {
  compactor: string;
  shouldCompact: (
    lastCycleUsage: CycleUsage | null | undefined,
    limit: number,
  ) => string | undefined;
};

/** Default Builder history compaction policy based on per-cycle input token usage. */
export const usageCompactionPolicy: CompactionPolicy = {
  compactor: TRIM_HISTORY_COMPACTOR,
  shouldCompact: compactionTriggerReason,
};
