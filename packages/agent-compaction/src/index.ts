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
const TRIM_HISTORY_VERSION = "6";

type ToolCallBlock = Extract<ContentBlock, { type: "tool_call" }>;
type ToolResultBlock = Extract<ContentBlock, { type: "tool_result" }>;

// Never keep a clipped opening: a coder read clipped writes as broken files and rewrote them.
const KEEP_CHARS = 600;
// Where a note says a result was saved; only the run that saved it can read it there.
const SAVED_RESULT = "tool-output:///";
// No provider gives a call an id that starts like this, so a carried call never shares an id with
// a call the new run makes.
const RESUMED_CALL = "resumed-";
// The first block of every message carried on from an earlier run. A carried task can have no tool
// call, so only this marks where one starts; it is plain text, which every provider takes.
const CARRIED_MESSAGE = "[Carried on from an earlier run]";
// The trigger a director gives when the provider refused the prompt as too long.
const CONTEXT_OVERFLOW = "context_overflow";

const JsonObject = type("Record<string, unknown>");
const FILE_TOOLS = new Set(["read_file", "write_file", "edit_file"]);

// Overestimates history tokens to leave room for system prompt and tools.
const CHARS_PER_TOKEN = 3.5;
const KEPT_SHARE = 0.5;
const REASONING_TURNS = 2;

export const SHELL_OUTPUT_CHARS = 10_240;
const SHELL_TAIL_LINES = 120;
const SHELL_LINE_CHARS = 240;
const SHELL_NOTE_CHARS = 320;
const SHELL_ERROR_SHARE = 0.5;
const SHELL_ERROR_LINE =
  /error|fail|✗|exception|panic|fatal|denied|cannot|not found/i;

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
// Wait the full 10m upper bound so we never rewrite a still-warm OpenAI prefix.
const OPENAI_CACHE = {
  softCap: 220_000,
  ttlMs: { short: 10 * MINUTE_MS, long: 24 * 60 * MINUTE_MS },
};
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

const isCarriedLong = (item: ToolResultBlock["content"][number]) =>
  item.type === "text" &&
  (item.text.length > KEEP_CHARS || item.text.includes(SAVED_RESULT));

function withNote(
  block: ToolResultBlock,
  note: string,
  match: (item: ToolResultBlock["content"][number]) => boolean = isLong,
): ToolResultBlock {
  return {
    ...block,
    content: block.content.map((item) => {
      if (item.type === "text" && match(item)) return { ...item, text: note };
      return item;
    }),
  };
}

// A trimmed result is saved where read_file finds it, as the size cap's are; asking for a rerun
// cost the coder a whole check-app. The key carries the turn's time because a provider such as
// Gemini numbers calls from 0 in every response, so call ids repeat within one conversation.
function savedResult(
  block: ToolResultBlock,
  timestamp: number,
  blobs: StrategyBlob[],
): ToolResultBlock {
  if (!block.content.some(isLong)) return block;
  const text = textOf(block.content);
  const key = `trimmed-${timestamp}-${block.callId}`;
  blobs.push({
    key,
    bytes: new TextEncoder().encode(text),
    contentType: "text/plain",
  });
  return withNote(
    block,
    `[${text.length} characters of an earlier result, not kept after compaction; read_file ${SAVED_RESULT}${key} returns it]`,
  );
}

// Nothing is saved for a later run: it cannot read what an earlier run saved.
function carriedResult(block: ToolResultBlock): ToolResultBlock {
  if (!block.content.some(isCarriedLong)) return block;
  return withNote(
    block,
    `[${textOf(block.content).length} characters of a result from an earlier run, not kept; make the call again if you need it]`,
    isCarriedLong,
  );
}

function trimBlock(
  block: ContentBlock,
  shortenResult: (block: ToolResultBlock) => ToolResultBlock,
): ContentBlock[] {
  if (block.type === "thinking" || block.type === "redacted_thinking") {
    return [];
  }
  if (block.type === "tool_call") return [shortenCall(block)];
  if (block.type === "tool_result") return [shortenResult(block)];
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

// The tokens of history a model keeps of inputTokens (context window less completion reserve):
// half, so the system prompt, the tools and the turns to come fit in the rest.
export function keptHistoryTokens(inputTokens: number): number {
  return Math.floor(inputTokens * KEPT_SHARE);
}

function hasToolResult(turn: ConversationTurn): boolean {
  return turn.content.some((block) => block.type === "tool_result");
}

function isMessage(turn: ConversationTurn): boolean {
  return turn.role === "user" && !hasToolResult(turn);
}

function isCarried(turn: ConversationTurn): boolean {
  const [first] = turn.content;
  return (
    isMessage(turn) && first?.type === "text" && first.text === CARRIED_MESSAGE
  );
}

function markCarried(turn: ConversationTurn): ConversationTurn {
  if (!isMessage(turn) || isCarried(turn)) return turn;
  return {
    ...turn,
    content: [{ type: "text", text: CARRIED_MESSAGE }, ...turn.content],
  };
}

// Where a history that carries on earlier runs can be cut: the start of each carried task after the
// first, then the start of the task this run was handed. A cut anywhere else would leave a tool
// result without its call. Only carried messages mark an earlier task: a later user message can be
// a director's note, and a cut there would drop the task the note is about.
function carriedTaskStarts(turns: readonly ConversationTurn[]): number[] {
  const lastCarried = turns.findLastIndex(isCarried);
  const starts: number[] = [];
  if (lastCarried === -1) return starts;
  for (const [index, turn] of turns.entries()) {
    if (index === 0 || !isMessage(turn)) continue;
    starts.push(index);
    if (index > lastCarried) break;
  }
  return starts;
}

function trimToBudget(turns: readonly ConversationTurn[], budget: number) {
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
          return trimBlock(block, (result) =>
            savedResult(result, turn.timestamp, blobs),
          );
        }),
      };
    });
  const output = [...current.slice(0, 1), ...recentFirst.reverse()];
  return {
    output,
    trimmedTurns,
    blobs,
    supersededResults: superseded.results.size,
    pinnedSpecs: pinned.size,
  };
}

// The estimate counts neither the system prompt nor the tools, so on a small window the provider
// can refuse a history that fits the budget. The director compacts once before it asks again, so
// after a refusal that one compaction leaves only the task this run was handed. Otherwise the
// oldest carried tasks go, whole, until the rest fits.
function evictToBudget(
  turns: readonly ConversationTurn[],
  budget: number,
  refused: boolean,
) {
  const starts = carriedTaskStarts(turns);
  const lastStart = starts.at(-1);
  if (refused && lastStart !== undefined) {
    const kept = trimToBudget(turns.slice(lastStart), budget);
    return { evictedTurns: lastStart, kept };
  }
  let evictedTurns = 0;
  let kept = trimToBudget(turns, budget);
  for (const start of starts) {
    if (estimateTokens(kept.output) <= budget) break;
    evictedTurns = start;
    kept = trimToBudget(turns.slice(start), budget);
  }
  return { evictedTurns, kept };
}

export function trimHistory(inputTokens: number): Compactor {
  return {
    name: TRIM_HISTORY_COMPACTOR,
    version: TRIM_HISTORY_VERSION,
    apply: async (turns: ConversationTurn[], { state, trigger }) => {
      const budget = keptHistoryTokens(
        cappedInput(
          state.lastCycleSource?.provider,
          state.lastCycleSource?.model,
          inputTokens,
        ),
      );
      const { evictedTurns, kept } = evictToBudget(
        turns,
        budget,
        trigger === CONTEXT_OVERFLOW,
      );
      const { output, trimmedTurns, blobs, supersededResults, pinnedSpecs } =
        kept;
      return {
        output,
        record: {
          strategy: TRIM_HISTORY_COMPACTOR,
          version: TRIM_HISTORY_VERSION,
          parameters: {
            budget,
            charsPerToken: CHARS_PER_TOKEN,
            keepChars: KEEP_CHARS,
          },
          reason: "context",
          decisions: {
            trimmedTurns,
            evictedTurns,
            savedResults: blobs.length,
            supersededResults,
            pinnedSpecs,
            tokensBefore: estimateTokens(turns),
            tokensAfter: estimateTokens(output),
          },
        },
        blobs,
      };
    },
  };
}

// A provider such as Gemini numbers calls from 0 in every response, so a carried call would share
// its id with a call of the new run, and Interchange refuses a conversation that repeats one. Each
// carried call takes an id of its own, and its result follows it; a history carried on twice is
// numbered again from the start.
function renumberCalls(turns: readonly ConversationTurn[]): ConversationTurn[] {
  const renumbered = new Map<string, string>();
  let calls = 0;
  return turns.map((turn) => ({
    ...turn,
    content: turn.content.map((block) => {
      if (block.type === "tool_call") {
        const id = `${RESUMED_CALL}${calls}`;
        calls += 1;
        renumbered.set(block.id, id);
        return { ...block, id };
      }
      if (block.type === "tool_result") {
        const callId = renumbered.get(block.callId);
        if (callId === undefined) return block;
        return { ...block, callId };
      }
      return block;
    }),
  }));
}

// The history a new run starts from when it carries on an earlier run's conversation: no reasoning,
// every long tool argument and result replaced with a note, every call under an id the new run's
// model cannot give, every message marked as carried, and only the newest messages with their work
// that fit in tokens. Undefined when the newest message with its work does not fit.
export function resumeHistory(
  turns: readonly ConversationTurn[],
  tokens: number,
): ConversationTurn[] | undefined {
  const shortened = renumberCalls(turns).map((turn) =>
    markCarried({
      ...turn,
      content: turn.content.flatMap((block) => trimBlock(block, carriedResult)),
    }),
  );
  // A cut anywhere else would leave a tool result without its call.
  let from: number | undefined;
  for (let index = shortened.length - 1; index >= 0; index -= 1) {
    const turn = shortened[index];
    if (!turn || !isMessage(turn)) continue;
    if (estimateTokens(shortened.slice(index)) > tokens) break;
    from = index;
  }
  if (from === undefined) return undefined;
  return shortened.slice(from);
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
