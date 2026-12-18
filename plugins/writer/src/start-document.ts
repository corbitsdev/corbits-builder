import { type } from "arktype";
import { defineStarter } from "@corbits-builder/plugin";
import { DOCUMENT_WRITER_PACKAGE, writerTask } from "./task.ts";

// Any document the coordinator names, written from every other filed document. The known kinds
// keep their own writers for the fields and templates those carry.
export default defineStarter(
  type({ "+": "reject", agent: "'writer-document'" }),
  type({ kind: "string", title: "string", instruction: "string" }),
  async (_start, { kind, title, instruction }, project) => ({
    runs: [
      await project.startConcurrent({
        agent: DOCUMENT_WRITER_PACKAGE,
        assignment: ({ versions, document }) =>
          writerTask(
            {
              kind,
              instruction: `Title: ${title}\n\n${instruction}`,
              sources: [...versions]
                .filter(([filed]) => filed !== "app" && filed !== kind)
                .map(([, version]) => version),
              current: versions.get(kind),
            },
            document,
          ),
      }),
    ],
    notStarted: [],
  }),
);
