import { type } from "arktype";
import { defineStarter } from "@corbits-builder/plugin";

// The run keeps what it was asked as its record, and saves it as the project's notes.
export default defineStarter(
  type({ "+": "reject", agent: "'tester-probe'" }),
  type({ instruction: "string" }),
  async ({ agent }, { instruction }, project) => {
    const { runId } = await project.startAlone({
      agent,
      assignment: () => instruction,
      busy: () => new Error("Another probe is starting."),
      keep: () => ({
        record: { asked: instruction },
        values: { "tester.notes": instruction },
      }),
    });
    return { runs: [{ runId }], notStarted: [] };
  },
);
