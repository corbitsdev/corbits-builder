import { expect, test } from "bun:test";
import type { Filed, Kept, StarterProject } from "@corbits-builder/plugin";
import starter from "./start.ts";

const unused = () => {
  throw new Error("the writer's start does not call this");
};

const filed: Filed = {
  versions: new Map(),
  approved: () => undefined,
  document: unused,
  design: unused,
  startHere: () => undefined,
};

async function keptFor(agent: string): Promise<Kept> {
  let kept: Kept | undefined;
  const project: StarterProject = {
    appStarters: new Map(),
    heldBack: unused,
    state: unused,
    values: unused,
    working: unused,
    startConcepts: unused,
    startAlone: unused,
    startConcurrent: async ({ keep }) => {
      kept = await keep?.(filed);
      return { runId: "run-1" };
    },
  };
  await starter.run(
    { agent },
    { instruction: "Write the document." },
    project,
    "",
  );
  if (kept === undefined) throw new Error("the writer kept nothing");
  return kept;
}

test("writing the build plan keeps no value, as it does not write the outline", async () => {
  expect(await keptFor("writer-build-plan")).toEqual({});
});
