import { posix } from "node:path";
import { stripVTControlCharacters } from "node:util";
import { type } from "arktype";
import { INPUTS_DIRECTORY } from "@corbits-builder/schemas/app-files";
import { readCheckDetail } from "@corbits-builder/schemas/check-detail";
import type {
  Compactor,
  ContentBlock,
  ConversationTurn,
  StrategyBlob,
} from "@intx/types/runtime";

export const TRIM_HISTORY_COMPACTOR = "@corbits-builder/trim-history";

type ToolCallBlock = Extract<ContentBlock, { type: "tool_call" }>;
type ToolResultBlock = Extract<ContentBlock, { type: "tool_result" }>;

// Old tool arguments and results longer than this are replaced by a note. Never keep a clipped
// opening: a coder read its own clipped writes as broken files and spent a whole turn rewriting.
const KEEP_CHARS = 600;

const JsonObject = type("Record<string, unknown>");

const FILE_TOOLS = new Set(["read_file", "write_file", "edit_file"]);

// Provider token counts on overflow against prompt characters: 3.9 chars/token for the coder, 4.9
// for the coordinator. Those counts include system prompt and tools, so 3.5 overestimates history.
const CHARS_PER_TOKEN = 3.5;
// Compacted history fills half of the prompt size that triggers compaction, leaving room to grow
// before the next one.
const KEPT_SHARE = 0.5;
// Keep reasoning only on the newest assistant turns; older reasoning blocks bloat context.
const REASONING_TURNS = 2;

// run_shell output longer than this is trimmed before it enters history.
export const SHELL_OUTPUT_CHARS = 2_400;
const SHELL_TAIL_LINES = 30;
const SHELL_LINE_CHARS = 240;
// Room kept for the closing note and the line that marks what was left out.
const SHELL_NOTE_CHARS = 320;
// Earlier error lines take at most this share of the kept text, so the tail always has room.
const SHELL_ERROR_SHARE = 0.5;
const SHELL_ERROR_LINE =
  /error|fail|✗|exception|panic|fatal|denied|cannot|not found/i;

/** A pluggable compaction policy passed into an agent director. */
export type CompactionPolicy = {
  compactor: string;
  shouldCompact: (signal: {
    // The three counts together are the whole prompt of the last inference.
    usage: { input: number; cacheRead: number; cacheWrite: number } | undefined;
    // The adapter alone does not name the provider: two providers can share one wire protocol.
    provider: string | undefined;
    model: string | undefined;
    // Counted from the last assistant turn, which is when the provider last saw the prompt.
    idleMs: number;
    limit: number;
  }) => string | undefined;
};

// "short" is the provider's default prompt cache lifetime and "long" its extended one.
export const CacheRetention = type.or("'short'", "'long'");
export type CacheRetention = typeof CacheRetention.infer;

const CachingProvider = type.or(
  "'anthropic'",
  "'openai-responses'",
  "'codex'",
  "'xai'",
  "'google-genai'",
);

const MINUTE_MS = 60_000;
// OpenAI keeps a default cache entry for 5 to 10 minutes. The policy waits the full 10: taking a
// warm cache for cold rewrites a prefix that was still cached, and the reverse only delays a trim.
const OPENAI_CACHE = {
  softCap: 220_000,
  ttlMs: { short: 10 * MINUTE_MS, long: 24 * 60 * MINUTE_MS },
};
// softCap is in tokens: past it the prompt is compacted even while its cache is warm.
const PROVIDER_CACHES: Record<
  typeof CachingProvider.infer,
  { softCap: number; ttlMs: Record<CacheRetention, number> }
> = {
  anthropic: {
    softCap: 170_000,
    ttlMs: { short: 5 * MINUTE_MS, long: 60 * MINUTE_MS },
  },
  "openai-responses": OPENAI_CACHE,
  codex: OPENAI_CACHE,
  xai: {
    softCap: 180_000,
    ttlMs: { short: 5 * MINUTE_MS, long: 5 * MINUTE_MS },
  },
  "google-genai": {
    softCap: 180_000,
    ttlMs: { short: 5 * MINUTE_MS, long: 5 * MINUTE_MS },
  },
};

// A prompt this small costs little to send uncached, so a cold cache alone does not compact it.
const MIN_COLD_COMPACTION_TOKENS = 15_000;

function shortenObject(record: Readonly<Record<string, unknown>>) {
  const result: Record<string, unknown> = {};
  for (const [key, item] of Object.entries(record)) {
    result[key] = shortenValue(item);
  }
  return result;
}

function shortenValue(value: unknown): unknown {
  if (typeof value === "string") {
    if (value.length <= KEEP_CHARS) return value;
    return `[${value.length} characters written; the file holds them, not kept after compaction]`;
  }
  if (Array.isArray(value)) return value.map(shortenValue);
  if (JsonObject.allows(value)) return shortenObject(value);
  return value;
}

function shortenCall(block: ToolCallBlock): ToolCallBlock {
  return { ...block, arguments: shortenObject(block.arguments) };
}

function textOf(blocks: readonly ContentBlock[]): string {
  return blocks
    .filter((block) => block.type === "text")
    .map((block) => block.text)
    .join("");
}

const isLong = (item: ToolResultBlock["content"][number]) =>
  item.type === "text" && item.text.length > KEEP_CHARS;

function withNote(block: ToolResultBlock, note: string): ToolResultBlock {
  return {
    ...block,
    content: block.content.map((item) => {
      if (item.type === "text" && isLong(item)) return { ...item, text: note };
      return item;
    }),
  };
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
  if (block.type === "tool_call") return [shortenCall(block)];
  if (block.type === "tool_result") {
    if (!block.content.some(isLong)) return [block];
    const text = textOf(block.content);
    const key = `trimmed-${timestamp}-${block.callId}`;
    blobs.push({
      key,
      bytes: new TextEncoder().encode(text),
      contentType: "text/plain",
    });
    return [
      withNote(
        block,
        `[${text.length} characters of an earlier result, not kept after compaction; read_file tool-output:///${key} returns it]`,
      ),
    ];
  }
  return [block];
}

// Call ids repeat across responses, so a result belongs to the latest call of its id before it.
function pairCalls(turns: readonly ConversationTurn[]) {
  const calls = new Map<string, ToolCallBlock>();
  const pairs: { call: ToolCallBlock; result: ToolResultBlock }[] = [];
  for (const block of turns.flatMap((turn) => turn.content)) {
    if (block.type === "tool_call") calls.set(block.id, block);
    if (block.type !== "tool_result") continue;
    const call = calls.get(block.callId);
    if (call) pairs.push({ call, result: block });
  }
  return pairs;
}

// A later write_file holds the whole file, so it replaces every earlier read, write and edit of
// its path. A later read replaces only a read with the same arguments, because a read of another
// range does not show what the earlier one did.
function findSuperseded(turns: readonly ConversationTurn[]) {
  const calls = new Set<ContentBlock>();
  const results = new Map<ContentBlock, string>();
  const written = new Set<string>();
  const reread = new Set<string>();
  let passed = false;
  // A short result is kept as it is, so it gets no note and is not counted as superseded.
  const supersede = (result: ToolResultBlock, note: string) => {
    if (result.content.some(isLong)) results.set(result, note);
  };
  for (const { call, result } of pairCalls(turns).reverse()) {
    const path = call.arguments["path"];
    if (FILE_TOOLS.has(call.name) && typeof path === "string") {
      const file = posix.normalize(path);
      // The same read asked with ./ in its path, or its arguments in another order, is one view.
      const view = JSON.stringify([
        file,
        Object.entries(call.arguments)
          .filter(([key]) => key !== "path")
          .sort(([a], [b]) => a.localeCompare(b)),
      ]);
      let by: string | undefined;
      if (call.name === "read_file" && reread.has(view)) by = "read_file";
      if (written.has(file)) by = "write_file";
      if (by !== undefined) {
        calls.add(call);
        supersede(
          result,
          `[superseded by a later ${by} of ${file}, not kept after compaction]`,
        );
      }
      if (result.isError !== true && call.name === "write_file") {
        written.add(file);
      }
      if (result.isError !== true && call.name === "read_file") {
        reread.add(view);
      }
    }
    const check = readCheckDetail(result.detail);
    if (!check) continue;
    if (result.isError !== true && check.checkPassed) passed = true;
    else if (passed) {
      supersede(
        result,
        "[a check failure that a later check run passed, not kept after compaction]",
      );
    }
  }
  return { calls, results };
}

// The specs the hub lays out for a run; the agent works from them for the whole task.
function readsInputSpec(call: ToolCallBlock): boolean {
  const path = call.arguments["path"];
  return (
    call.name === "read_file" &&
    typeof path === "string" &&
    posix.normalize(path).split("/").includes(INPUTS_DIRECTORY)
  );
}

function estimateTokens(values: readonly object[]): number {
  return Math.ceil(
    values.reduce((sum, value) => sum + JSON.stringify(value).length, 0) /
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
 * completion reserve) or of the soft cap of the provider that served the last inference, whichever
 * is lower, with reasoning only on the last two assistant turns. Older tool arguments
 * and results are replaced with notes pointing at saved blobs. Results a later call made redundant
 * are replaced with a note wherever they are, and reads of the input specs are trimmed last. No
 * tool call or result is removed, so every call keeps its result.
 */
export function trimHistory(inputTokens: number): Compactor {
  return {
    name: TRIM_HISTORY_COMPACTOR,
    version: "5",
    apply: async (turns: ConversationTurn[], { state }) => {
      const budget = Math.floor(
        cappedInput(
          state.lastCycleSource?.provider,
          state.lastCycleSource?.model,
          inputTokens,
        ) * KEPT_SHARE,
      );
      const superseded = findSuperseded(turns);
      const current = turns.map((turn) => ({
        ...turn,
        content: turn.content.map((block) => {
          const note = superseded.results.get(block);
          if (block.type === "tool_result" && note !== undefined) {
            return withNote(block, note);
          }
          if (block.type === "tool_call" && superseded.calls.has(block)) {
            return shortenCall(block);
          }
          return block;
        }),
      }));
      let used = estimateTokens(current.slice(0, 1));
      const pinned = new Set<ContentBlock>();
      for (const { call, result } of pairCalls(current.slice(1)).reverse()) {
        if (!readsInputSpec(call)) continue;
        const cost = estimateTokens([result]);
        if (used + cost > budget) break;
        used += cost;
        pinned.add(result);
      }
      let assistantTurns = 0;
      let trimmedTurns = 0;
      const blobs: StrategyBlob[] = [];
      const recentFirst = current
        .slice(1)
        .reverse()
        .map((turn) => {
          let recent: ConversationTurn;
          if (turn.role === "assistant" && assistantTurns++ < REASONING_TURNS) {
            recent = turn;
          } else {
            recent = withoutReasoning(turn);
          }
          const cost =
            estimateTokens([recent]) -
            estimateTokens(recent.content.filter((block) => pinned.has(block)));
          if (trimmedTurns === 0 && used + cost <= budget) {
            used += cost;
            return recent;
          }
          trimmedTurns += 1;
          return {
            ...turn,
            content: turn.content.flatMap((block) => {
              if (pinned.has(block)) return [block];
              return trimBlock(block, turn.timestamp, blobs);
            }),
          };
        });
      const output = [...current.slice(0, 1), ...recentFirst.reverse()];
      return {
        output,
        record: {
          strategy: TRIM_HISTORY_COMPACTOR,
          version: "5",
          parameters: {
            budget,
            charsPerToken: CHARS_PER_TOKEN,
            keepChars: KEEP_CHARS,
          },
          reason: "context",
          decisions: {
            trimmedTurns,
            savedResults: blobs.length,
            supersededResults: superseded.results.size,
            pinnedSpecs: pinned.size,
            tokensBefore: estimateTokens(turns),
            tokensAfter: estimateTokens(output),
          },
        },
        blobs,
      };
    },
  };
}

// The first line is kept because run_shell heads a failed command with its exit code. The whole
// cleaned output is the blob to save under `key`, which the closing note tells the agent to read.
export function trimShellOutput(
  output: string,
  key: string,
): { content: string; blob: StrategyBlob | undefined } {
  if (output.length <= SHELL_OUTPUT_CHARS) {
    return { content: output, blob: undefined };
  }
  const clean = stripVTControlCharacters(output);
  if (clean.length <= SHELL_OUTPUT_CHARS) {
    return { content: clean, blob: undefined };
  }
  const lines = clean.split("\n").map((line) => {
    if (line.length <= SHELL_LINE_CHARS) return line;
    return `${line.slice(0, SHELL_LINE_CHARS)}…`;
  });
  const room = SHELL_OUTPUT_CHARS - SHELL_NOTE_CHARS;
  const leadRoom = room * SHELL_ERROR_SHARE;
  // The tail is chosen first, so error lines are looked for in everything it leaves out. It stops
  // where the first line and the error lines above it need their share of the room.
  let above = 0;
  for (const [index, line] of lines.entries()) {
    if (index === 0 || SHELL_ERROR_LINE.test(line)) above += line.length + 1;
  }
  let used = 0;
  const tail: string[] = [];
  for (const line of lines.slice(1).reverse()) {
    if (tail.length === SHELL_TAIL_LINES) break;
    if (SHELL_ERROR_LINE.test(line)) above -= line.length + 1;
    if (used + line.length + 1 + Math.min(above, leadRoom) > room) break;
    used += line.length + 1;
    tail.unshift(line);
  }
  let leadUsed = 0;
  const lead: string[] = [];
  const omittedEnd = lines.length - tail.length;
  for (const [index, line] of lines.slice(0, omittedEnd).entries()) {
    if (index !== 0 && !SHELL_ERROR_LINE.test(line)) continue;
    if (leadUsed + line.length + 1 > leadRoom) continue;
    leadUsed += line.length + 1;
    lead.push(line);
  }
  const kept = [...lead];
  const omitted = lines.length - lead.length - tail.length;
  if (omitted > 0) kept.push(`[${omitted} lines left out]`);
  kept.push(
    ...tail,
    `[run_shell output trimmed to its first line, its error lines and its last ${tail.length} of ${lines.length} lines; read_file tool-output:///${key} returns all ${clean.length} characters]`,
  );
  return {
    content: kept.join("\n"),
    blob: {
      key,
      bytes: new TextEncoder().encode(clean),
      contentType: "text/plain",
    },
  };
}

// xAI's API-key endpoint is served by the OpenAI Responses adapter, so a Grok model on that
// adapter takes xAI's cache record, not OpenAI's.
function providerCache(
  provider: string | undefined,
  model: string | undefined,
) {
  if (provider === "openai-responses" && model?.startsWith("grok-")) {
    return PROVIDER_CACHES.xai;
  }
  if (!CachingProvider.allows(provider)) return undefined;
  return PROVIDER_CACHES[provider];
}

// The provider's soft cap, or all of inputTokens when the window has less input room than that.
function cappedInput(
  provider: string | undefined,
  model: string | undefined,
  inputTokens: number,
): number {
  const cache = providerCache(provider, model);
  if (!cache) return inputTokens;
  return Math.min(cache.softCap, inputTokens);
}

// A warm cache under the cap is left alone, because rewriting history makes the provider read the
// whole prompt again uncached; an expired cache has no cached prompt left to lose. inputTokens is
// the context window less the completion reserve.
export function cacheAwareCompaction(
  retention: CacheRetention,
  inputTokens: number,
): CompactionPolicy {
  return {
    compactor: TRIM_HISTORY_COMPACTOR,
    shouldCompact: ({ usage, provider, model, idleMs, limit }) => {
      if (!usage) return undefined;
      const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
      let cap = limit;
      let ttlMs = Infinity;
      const cache = providerCache(provider, model);
      if (cache) {
        cap = Math.min(cache.softCap, inputTokens);
        ttlMs = cache.ttlMs[retention];
      }
      if (prompt > cap) return `input ${prompt} > ${cap}`;
      if (prompt >= MIN_COLD_COMPACTION_TOKENS && idleMs >= ttlMs)
        return `cache cold: idle ${idleMs} ms >= ${ttlMs} ms`;
      return undefined;
    },
  };
}
