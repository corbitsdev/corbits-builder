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

// What the host would keep for the run the writer's start deploys.
async function keptFor(workflow: string): Promise<Kept> {
  let kept: Kept | undefined;
  const project: StarterProject = {
    appStarters: new Map(),
    heldBack: unused,
    state: unused,
    values: unused,
    working: unused,
    startConcepts: unused,
    startAlone: unused,
    deploy: async ({ keep }) => {
      kept = await keep?.(filed);
      return { runId: "run-1" };
    },
  };
  await starter.run(
    { workflow },
    { instruction: "Write the document." },
    project,
    "",
  );
  if (kept === undefined) throw new Error("the writer kept nothing");
  return kept;
}

test("writing the requirements clears the saved outline until the writer saves a new one", async () => {
  expect(await keptFor("writer-product-requirements")).toEqual({
    values: { "requirements.outline": null },
  });
});

test("writing the build plan keeps no value, as it does not write the outline", async () => {
  expect(await keptFor("writer-build-plan")).toEqual({});
});
