import { expect, test } from "bun:test";
import type { Filed, StarterProject } from "@corbits-builder/plugin";
import starter from "./start.ts";

const unused = () => {
  throw new Error("the coder's start does not call this");
};

const filed: Filed = {
  versions: new Map(),
  approved: () => undefined,
  document: unused,
  design: unused,
  startHere: () => undefined,
};

// Starts a coder in a project with these saved values, and returns the starter its assignment
// asked the skill pack index for.
async function indexedFor(
  app: "new" | "existing",
  input: Record<string, unknown>,
  values: Readonly<Record<string, unknown>> = {},
) {
  const asked: (string | undefined)[] = [];
  const project: StarterProject = {
    appStarters: new Map(),
    heldBack: unused,
    state: unused,
    values: async (names) =>
      Object.fromEntries(names.map((name) => [name, values[name] ?? null])),
    working: async () => [],
    startConcepts: unused,
    startAlone: async ({ assignment }) => {
      await assignment(filed);
      return { runId: "run-1" };
    },
    deploy: unused,
  };
  await starter.run(
    { workflow: "coder", correlation: "coder", app },
    { instruction: "Build it.", ...input },
    project,
    (name) => {
      asked.push(name);
      return "";
    },
  );
  return asked;
}

test("a coder's assignment lists the skill packs of the starter its code begins from, or began from", async () => {
  expect(await indexedFor("new", { starter: "web-app" })).toEqual(["web-app"]);
  expect(await indexedFor("new", { starter: "bare" })).toEqual(["bare"]);
  expect(await indexedFor("new", {})).toEqual([undefined]);
  expect(
    await indexedFor("existing", {}, { "stack.starter": "web-app" }),
  ).toEqual(["web-app"]);
  expect(await indexedFor("existing", {})).toEqual([undefined]);
});
