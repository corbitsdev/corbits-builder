import { expect, test } from "bun:test";
import {
  actionSteps,
  awaitsGoAhead,
  canDrop,
  isDeclined,
  isSkipped,
  readyPlanGroups,
  stepIds,
  stepsForAction,
} from "./index.ts";

const step = (id: string, plugin = "designer", action = "mockup") => ({
  id,
  plugin,
  action,
});

const PLAN = [
  step("design", "designer", "mockup"),
  {
    id: "publish",
    plan: "publish-to-cloudflare",
    steps: [
      step("check", "publish", "check"),
      step("deploy", "cloudflare", "publish"),
    ],
  },
  {
    id: "manual",
    steps: [step("review", "stakeholder-approvals", "sign-off")],
  },
];

test("actionSteps and stepIds traverse top-level steps and groups in order", () => {
  expect(actionSteps(PLAN).map(({ id }) => id)).toEqual([
    "design",
    "check",
    "deploy",
    "review",
  ]);
  expect(stepIds(PLAN)).toEqual([
    "design",
    "publish",
    "check",
    "deploy",
    "manual",
    "review",
  ]);
});

test("stepsForAction and readyPlanGroups filter by action and ready-made plan", () => {
  expect(
    stepsForAction(PLAN, { plugin: "cloudflare", action: "publish" }).map(
      ({ id }) => id,
    ),
  ).toEqual(["deploy"]);
  expect(stepsForAction(PLAN, { plugin: "coder", action: "build" })).toEqual(
    [],
  );
  expect(readyPlanGroups(PLAN).map(({ id, plan }) => ({ id, plan }))).toEqual([
    { id: "publish", plan: "publish-to-cloudflare" },
  ]);
});

test("step state predicates reflect declined, go-ahead, skipped, and droppable rules", () => {
  expect(
    isDeclined({ declined: { by: "person", at: "2026-01-01T00:00:00Z" } }),
  ).toBe(true);
  expect(
    isDeclined({
      declined: { by: "person", at: "2026-01-01T00:00:00Z" },
      cancelled: { by: "person", at: "2026-01-01T00:01:00Z" },
    }),
  ).toBe(false);
  expect(isDeclined({})).toBe(false);

  expect(awaitsGoAhead({ askFirst: true })).toBe(true);
  expect(
    awaitsGoAhead({
      askFirst: true,
      goAhead: { by: "person", at: "2026-01-01T00:00:00Z" },
    }),
  ).toBe(false);
  expect(awaitsGoAhead({ askFirst: false })).toBe(false);

  expect(isSkipped("skipped")).toBe(true);
  expect(isSkipped("done")).toBe(false);

  expect(canDrop("waiting")).toBe(true);
  expect(canDrop("skipped")).toBe(true);
  expect(canDrop("done")).toBe(false);
  expect(canDrop("cancelled")).toBe(false);
});
