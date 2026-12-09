import { expect, test } from "bun:test";
import type { Fact } from "@corbits-builder/plugin";
import type { PlanViewChild } from "@corbits-builder/schemas/plan";
import { protectedSteps } from "./plan.ts";

const records = {
  facts: new Set<Fact>(),
  personFacts: new Set<Fact>(),
  asksApprovals: true,
};
// A check step that matches a failed record some earlier plan left.
const check: PlanViewChild = {
  id: "check",
  title: "Check the app",
  plugin: "tester",
  action: "check",
  input: {},
  askFirst: false,
  state: "failed",
  finished: false,
  kind: "check",
  checkId: "earlier",
};
const build: PlanViewChild = {
  id: "build",
  title: "Build the app",
  plugin: "builder",
  action: "build",
  input: {},
  askFirst: false,
  state: "not_started",
  finished: false,
  kind: "workflow",
};
const built: PlanViewChild = {
  id: "build",
  title: "Build the app",
  plugin: "builder",
  action: "build",
  input: {},
  askFirst: false,
  state: "done",
  finished: true,
  kind: "workflow",
  runId: "run",
};
const answered: PlanViewChild = {
  id: "ask",
  title: "Choose the look",
  plugin: "designer",
  action: "choose",
  input: {},
  askFirst: false,
  state: "done",
  finished: true,
  kind: "screen",
  answered: { by: "person", at: "2026-01-01T00:00:00.000Z" },
};

test("a plan is under way once one of its own steps has begun, not because a step matches an earlier record", () => {
  expect(protectedSteps([check, build], records)).toEqual([]);
  expect(protectedSteps([answered, build], records)).toEqual([
    { step: answered, reason: "done" },
    { step: build, reason: "underway" },
  ]);
  expect(protectedSteps([check, built], records)).toEqual([
    { step: check, reason: "underway" },
    { step: built, reason: "done" },
  ]);
});

test("a skipped step is not held for its approval, since it will not run", () => {
  const skipped: PlanViewChild = {
    id: "design",
    title: "Design the look",
    plugin: "designer",
    action: "mockup",
    input: {},
    askFirst: false,
    approval: { of: ["product_requirements"], when: "required" },
    declined: { by: "person", at: "2026-01-01T00:00:00.000Z" },
    state: "skipped",
    finished: true,
    kind: "workflow",
  };
  expect(protectedSteps([skipped], records)).toEqual([]);
});
