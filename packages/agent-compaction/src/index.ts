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

// Overestimates history tokens to leave room for system prompt and tools.
const CHARS_PER_TOKEN = 3.5;
const FILE_TOOLS = new Set(["read_file", "write_file", "edit_file"]);
// Never keep a clipped opening: a coder read clipped writes as broken files and rewrote them.
const KEEP_CHARS = 600;
const KEPT_SHARE = 0.5;
const MIN_COLD_COMPACTION_TOKENS = 15_000;
const MINUTE_MS = 60_000;
// Wait the full 10m upper bound so we never rewrite a still-warm OpenAI prefix.
const OPENAI_CACHE = {
  softCap: 220_000,
  ttlMs: { short: 10 * MINUTE_MS, long: 24 * 60 * MINUTE_MS },
};
const REASONING_TURNS = 2;
// A resumed run cannot read an earlier run's saved tool output, so the note sends it to the source.
const RESUMED_RESULT_NOTE =
  "[a result of an earlier run, not kept; read the file or run the command again]";
const SHELL_ERROR_LINE =
  /error|fail|✗|exception|panic|fatal|denied|cannot|not found/i;
const SHELL_ERROR_SHARE = 0.5;
const SHELL_LINE_CHARS = 240;
const SHELL_NOTE_CHARS = 320;
// Under Interchange's 10,000-character tool result cap, which would cut a longer result again.
export const SHELL_OUTPUT_CHARS = 9_800;
const SHELL_TAIL_LINES = 120;
export const TRIM_HISTORY_COMPACTOR = "@corbits-builder/trim-history";

export const CacheRetention = type.or("'short'", "'long'");
export type CacheRetention = typeof CacheRetention.infer;
const CachingProvider = type.or(
  "'anthropic'",
  "'openai-responses'",
  "'codex'",
  "'xai'",
  "'google-genai'",
);
const JsonObject = type("Record<string, unknown>");

export type CompactionPolicy = {
  compactor: string;
  shouldCompact: (signal: {
    usage: { input: number; cacheRead: number; cacheWrite: number } | undefined;
    provider: string | undefined;
    model: string | undefined;
    idleMs: number;
    limit: number;
  }) => string | undefined;
};
type ToolCallBlock = Extract<ContentBlock, { type: "tool_call" }>;
type ToolResultBlock = Extract<ContentBlock, { type: "tool_result" }>;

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
    const hasMedia = block.content.some((item) => item.type !== "text");
    const hasLongText = block.content.some(isLong);
    if (!hasMedia && !hasLongText) return [block];
    let next = block;
    if (hasLongText) {
      const text = textOf(block.content);
      const key = `trimmed-${timestamp}-${block.callId}`;
      blobs.push({
        key,
        bytes: new TextEncoder().encode(text),
        contentType: "text/plain",
      });
      next = withNote(
        next,
        `[${text.length} characters of an earlier result, not kept after compaction; read_file tool-output:///${key} returns it]`,
      );
    }
    if (hasMedia) {
      next = {
        ...next,
        content: next.content.map((item) =>
          item.type === "text"
            ? item
            : { type: "text", text: `[${item.type} omitted after compaction]` },
        ),
      };
    }
    return [next];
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

function findSuperseded(turns: readonly ConversationTurn[]) {
  const calls = new Set<ContentBlock>();
  const results = new Map<ContentBlock, string>();
  const modified = new Map<string, string>();
  const reread = new Set<string>();
  let passed = false;
  const supersede = (result: ToolResultBlock, note: string) => {
    if (result.content.some(isLong)) results.set(result, note);
  };
  for (const { call, result } of pairCalls(turns).reverse()) {
    const path = call.arguments["path"];
    if (FILE_TOOLS.has(call.name) && typeof path === "string") {
      const file = posix.normalize(path);
      const view = JSON.stringify([
        file,
        Object.entries(call.arguments)
          .filter(([key]) => key !== "path")
          .sort(([a], [b]) => a.localeCompare(b)),
      ]);
      let by: string | undefined;
      if (call.name === "read_file" && reread.has(view)) by = "read_file";
      // A later write or edit does not replace the read of an input spec: no saved result would hold it.
      if (modified.has(file) && !readsInputSpec(call)) by = modified.get(file);
      if (by !== undefined) {
        calls.add(call);
        supersede(
          result,
          `[superseded by a later ${by} of ${file}, not kept after compaction]`,
        );
      }
      if (
        result.isError !== true &&
        (call.name === "write_file" || call.name === "edit_file")
      ) {
        modified.set(file, call.name);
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
        if (used + cost > budget) continue;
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

// A task starts at a message to the agent: a user turn that answers no tool call.
function startsTask(turn: ConversationTurn): boolean {
  return (
    turn.role === "user" &&
    !turn.content.some((block) => block.type === "tool_result")
  );
}

function shortenForResume(turn: ConversationTurn): ConversationTurn {
  return {
    ...turn,
    content: turn.content.flatMap((block): ContentBlock[] => {
      if (block.type === "thinking" || block.type === "redacted_thinking")
        return [];
      if (block.type === "tool_call") return [shortenCall(block)];
      if (block.type === "tool_result" && block.content.some(isLong))
        return [withNote(block, RESUMED_RESULT_NOTE)];
      return [block];
    }),
  };
}

// Interchange refuses to import a conversation that repeats a call id, which Gemini does because it
// numbers calls from 0 in every response. A result answers the latest call of its id before it.
function withUniqueCallIds(turns: readonly ConversationTurn[]) {
  const used = new Set<string>();
  const renamed = new Map<string, string>();
  return turns.map((turn) => ({
    ...turn,
    content: turn.content.map((block): ContentBlock => {
      if (block.type === "tool_call") {
        let id = block.id;
        for (let copy = 1; used.has(id); copy++) id = `${block.id}#${copy}`;
        used.add(id);
        renamed.set(block.id, id);
        return { ...block, id };
      }
      if (block.type !== "tool_result") return block;
      const callId = renamed.get(block.callId);
      if (callId === undefined) return block;
      return { ...block, callId };
    }),
  }));
}

/**
 * An earlier run's conversation for a new run to carry on: its newest whole tasks that fit the
 * budget, with reasoning dropped, long tool arguments and results replaced by notes, and repeated
 * call ids made unique. Whole tasks keep every tool result after its call, and the history opens on
 * a user turn, as Gemini requires. Empty when not even the newest task fits.
 */
export function resumeHistory(
  turns: readonly ConversationTurn[],
  budgetTokens: number,
): ConversationTurn[] {
  const tasks: ConversationTurn[][] = [];
  for (const turn of turns) {
    if (startsTask(turn)) tasks.push([]);
    tasks.at(-1)?.push(shortenForResume(turn));
  }
  const kept: ConversationTurn[] = [];
  let used = 0;
  for (const task of tasks.reverse()) {
    used += estimateTokens(task);
    if (used > budgetTokens) break;
    kept.unshift(...task);
  }
  return withUniqueCallIds(kept);
}

// First line holds run_shell's exit code on failure.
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
  const head = lines.slice(0, 1);
  let leadUsed = head.join("").length + 1;
  const errors: string[] = [];
  const omittedEnd = lines.length - tail.length;
  // Nearest the tail first, so earlier error lines do not crowd out the failure that ended the run.
  for (const line of lines.slice(1, omittedEnd).reverse()) {
    if (!SHELL_ERROR_LINE.test(line)) continue;
    if (leadUsed + line.length + 1 > leadRoom) continue;
    leadUsed += line.length + 1;
    errors.unshift(line);
  }
  const kept = [...head, ...errors];
  const omitted = lines.length - kept.length - tail.length;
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

// xAI's API-key endpoint uses the openai-responses adapter, so grok- models take xAI's cache limits.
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

function cappedInput(
  provider: string | undefined,
  model: string | undefined,
  inputTokens: number,
): number {
  const cache = providerCache(provider, model);
  if (!cache) return inputTokens;
  return Math.min(cache.softCap, inputTokens);
}

export function cacheAwareCompaction(
  retention: CacheRetention,
  inputTokens: number,
): CompactionPolicy {
  return {
    compactor: TRIM_HISTORY_COMPACTOR,
    shouldCompact: ({ usage, provider, model, idleMs, limit }) => {
      if (!usage) return undefined;
      let prompt = usage.input + usage.cacheRead + usage.cacheWrite;
      // The google-genai adapter reports the whole prompt as input, with its cached part again as cacheRead.
      if (provider === "google-genai") prompt = usage.input;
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
