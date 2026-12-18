// Replies that must not enter a run's log: a runaway that repeats one passage, and a reply cut off
// before it said or did anything. Both are drawn again with other sampling options (sampling.ts).
import { deflateSync } from "node:zlib";
import type { Turn } from "@corbits-experimental/core-protocol";

// A model's runaway turns repeat one passage back to back until the output cap: a 136 KB designer
// turn restated one pair of lines for 114000 characters, a coder text repeated one sentence and
// another "br>br>br>". A stream is cut once its newest characters are at least REPEATS exact
// copies of one passage spanning MIN_SPAN characters. A designer drafting a mockup in its
// reasoning writes identical placeholder cards back to back: six 871-character recipe cards
// tripped an 800-character span. A runaway runs to the output cap, so a span past any drafted
// page still cuts it a tenth of the way in.
const REPEATS = 4;
const MIN_SPAN = 12000;
const RECENT = 16000;
const CHECK_EVERY = 32;
const PROBE = 16;

// The length of the run at the end of `text` that repeats with period `period`.
function periodicSpan(text: string, period: number): number {
  let at = text.length - 1;
  while (at - period >= 0 && text[at] === text[at - period]) at--;
  return text.length - 1 - at + period;
}

/** Takes each streamed piece of one block and says whether the block now repeats one passage. */
export function repetitionWatch(): (piece: string) => boolean {
  let recent = "";
  let unchecked = 0;
  return (piece) => {
    recent = (recent + piece).slice(-RECENT);
    unchecked += piece.length;
    if (unchecked < CHECK_EVERY || recent.length < MIN_SPAN) return false;
    unchecked = 0;
    // Every earlier copy of the newest characters, nearest first, is a candidate period.
    const end = recent.length - PROBE;
    const probe = recent.slice(end);
    for (
      let at = recent.lastIndexOf(probe, end - 1);
      at !== -1 && (end - at) * REPEATS <= recent.length;
      at = recent.lastIndexOf(probe, at - 1)
    ) {
      const span = periodicSpan(recent, end - at);
      if (span >= MIN_SPAN && span >= (end - at) * REPEATS) return true;
    }
    return false;
  };
}

// Short replies compress poorly whatever they say, so only long ones are judged.
const MIN_JUDGED = 8000;
// Reasoning restates itself more than prose does; its bound is this share of the reply's.
const REASONING_SHARE = 0.4;

function compressesBelow(text: string, ratio: number): boolean {
  if (text.length <= MIN_JUDGED) return false;
  return deflateSync(text).length < Buffer.byteLength(text) * ratio;
}

export type ReplyVerdict = "ok" | "degenerate-turn" | "cut-off-turn";

/**
 * Whether a finished reply may enter the log. A reply that calls a tool always may. One whose
 * text, or whose reasoning when it has no text, deflates below `repetitionRatio` of its size
 * repeats itself. One with neither a call nor text was otherwise cut off.
 */
export function judgeReply(turn: Turn, repetitionRatio: number): ReplyVerdict {
  if (turn.content.some((block) => block.type === "tool_call")) return "ok";
  // A refusal says why; drawing it again would not change the model's mind.
  if (turn.content.some((block) => block.type === "refusal")) return "ok";
  const text = turn.content
    .flatMap((block) => (block.type === "text" ? [block.text] : []))
    .join("");
  if (text.trim() !== "")
    return compressesBelow(text, repetitionRatio) ? "degenerate-turn" : "ok";
  const thinking = turn.content
    .flatMap((block) => (block.type === "thinking" ? [block.thinking] : []))
    .join("");
  return compressesBelow(thinking, repetitionRatio * REASONING_SHARE)
    ? "degenerate-turn"
    : "cut-off-turn";
}
