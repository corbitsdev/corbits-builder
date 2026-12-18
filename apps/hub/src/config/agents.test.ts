import { expect, test } from "bun:test";
import { AGENT_WORDING } from "./agents.ts";

// The conversation shows the person a failed child's note as its first line, with everything after
// "Recorded reason" folded under Details, so the coordinator's guidance must come before it.
test("a failed child's note ends with its recorded reason", () => {
  const { childEnded } = AGENT_WORDING;
  for (const template of [
    childEnded.failed,
    ...Object.values(childEnded.failedBy ?? {}),
  ])
    expect(template).toEndWith("Recorded reason ({code}): {reason}");
});
