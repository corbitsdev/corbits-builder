// When `before` asks for a compaction: past the bound model's soft cap, or once the provider's
// prompt cache has gone cold, since then the next request pays for the whole prompt anyway and a
// shorter one costs less.
import type { TokenUsage } from "@corbits-experimental/core-protocol";
import type { BoundModel } from "../types.ts";

export type CompactionSignal = {
  /** The last reply's usage; undefined before the first reply. */
  readonly usage: TokenUsage | undefined;
  readonly bound: BoundModel;
  /** Since the last assistant turn, when the provider last read the prompt. */
  readonly idleMs: number;
  readonly minColdTokens: number;
};

/** The compaction reason, a name segment Core records, or undefined to leave the history alone. */
export function compactionReason(
  signal: CompactionSignal,
): "soft-cap" | "cache-cold" | undefined {
  const { usage, bound, idleMs, minColdTokens } = signal;
  if (usage === undefined) return undefined;
  // Every provider reports the cached part of the prompt apart from its fresh input.
  const prompt = usage.input + usage.cacheRead + usage.cacheWrite;
  if (prompt > bound.softCapTokens) return "soft-cap";
  if (prompt >= minColdTokens && idleMs >= bound.cacheTtlMs)
    return "cache-cold";
  return undefined;
}
