import { wording } from "../../../config.ts";
import type { RoomStatusFacts } from "./room-status.ts";

const copy = wording.composer;

export function composerPlaceholder(input: {
  /** The coordinator's questions wait on the person; a message sent instead answers them in its own words. */
  questionsOpen: boolean;
  /** What the open question's screen asks of the prompt box, when it says. */
  screenReply: string | undefined;
  facts: Pick<RoomStatusFacts, "thinking" | "app">;
  /** No pane deliverables yet. */
  nothingFiled: boolean;
}): string {
  if (input.questionsOpen)
    return input.screenReply ?? wording.questions.composerPlaceholder;
  const { thinking, app } = input.facts;
  // Work under way asks for a reply, and names no one.
  if (thinking) return copy.reply;
  if (app === "running") return copy.change;
  if (app === "failed") return copy.fix;
  if (input.nothingFiled) return copy.making;
  return copy.reply;
}
