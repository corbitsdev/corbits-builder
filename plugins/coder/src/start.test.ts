import { expect, test } from "bun:test";
import type { StarterProject } from "@corbits-builder/plugin";
import starter from "./start.ts";

const unused = () => {
  throw new Error("the coder's start does not call this");
};

// Whether the coder a start block and input start carries on from the last coder.
async function resumes(
  app: "new" | "existing",
  input: Record<string, unknown>,
) {
  let resume: boolean | undefined;
  const project: StarterProject = {
    appStarters: new Map(),
    heldBack: unused,
    state: unused,
    values: unused,
    working: unused,
    deploy: unused,
    startConcepts: unused,
    startAlone: async (run) => {
      resume = run.resume;
      return { runId: "run-1" };
    },
  };
  await starter.run(
    { workflow: "coder", correlation: "coder", app },
    input,
    project,
    "",
  );
  return resume;
}

test("a change carries on from the last coder unless it asks for a fresh start, and a first build never does", async () => {
  const instruction = "Make the save button save.";
  expect(await resumes("existing", { instruction })).toBe(true);
  expect(await resumes("existing", { instruction, fresh: true })).toBe(false);
  expect(await resumes("new", { instruction })).toBe(false);
});
