import { expect, test } from "bun:test";
import { personFacts, projectFacts, stepApprovals } from "./facts.ts";

const filed = (kind: string, version: number, approvedVersion?: number) =>
  approvedVersion === undefined
    ? { kind, version, filedAt: "2026-01-02" }
    : { kind, version, filedAt: "2026-01-02", approvedVersion };

const facts = (
  artifacts: Parameters<typeof personFacts>[0],
  preferences: Record<string, string> = {},
) => [...projectFacts({ artifacts, preferences, checks: [] })].sort();

test("requirements stay approved once the person approved a version: a later version does not reopen the gate", () => {
  expect(facts([filed("product_requirements", 2)])).toEqual([
    "filed:product_requirements",
  ]);
  // v2 filed after the person approved v1: still approved, for the plan and for the person's own go-ahead.
  expect(facts([filed("product_requirements", 2, 1)])).toEqual([
    "approved:product_requirements",
    "filed:product_requirements",
  ]);
  expect([...personFacts([filed("product_requirements", 2, 1)])]).toEqual([
    "approved:product_requirements",
  ]);
  expect([...personFacts([filed("product_requirements", 2)])]).toEqual([]);
});

test("a version a plan step's run wrote after the approval puts the document to the person again", () => {
  const written = (approvedVersion: number) => ({
    ...filed("product_requirements", 2, approvedVersion),
    writtenFor: { step: "requirements", version: 2, at: "2026-01-02" },
  });
  expect([...personFacts([written(1)])]).toEqual([]);
  expect([...personFacts([written(2)])]).toEqual([
    "approved:product_requirements",
  ]);
  expect(stepApprovals([written(1)])).toEqual([
    { step: "requirements", fact: "approved:product_requirements" },
  ]);
});

test("an option a plan step's run wrote after the design was chosen puts the choice to the person again", () => {
  const design = filed("design", 1, 1);
  const option = (at: string) => ({
    ...filed("design_option", 1),
    writtenFor: { step: "mockup", version: 1, at },
  });
  expect([...personFacts([design, option("2026-01-01")])]).toEqual([
    "design_chosen",
  ]);
  expect([...personFacts([design, option("2026-01-03")])]).toEqual([]);
  expect(stepApprovals([option("2026-01-03")])).toEqual([
    { step: "mockup", fact: "design_chosen" },
  ]);
});

test("a design is chosen only at its current version, so a newer design is not chosen by the person", () => {
  expect([...personFacts([filed("design", 2, 1)])]).toEqual([]);
  expect(facts([filed("design", 2, 1)])).toEqual([]);
});

test("when the person leaves approvals to the agent, every filed document counts as approved", () => {
  expect(
    facts([filed("product_requirements", 1), filed("build_plan", 3)], {
      agent_decides_approvals: "yes",
    }),
  ).toEqual([
    "approved:build_plan",
    "approved:product_requirements",
    "filed:build_plan",
    "filed:product_requirements",
  ]);
});

test("a design is chosen only when the person approved its current version, whoever decides the documents", () => {
  expect(facts([filed("design_option", 1), filed("design", 2, 2)])).toEqual([
    "design_chosen",
    "filed:design_option",
  ]);
  expect(
    facts([filed("design", 2)], { agent_decides_approvals: "yes" }),
  ).toEqual([]);
});

test("an imported app exists with no document filed", () => {
  expect(facts([filed("app", 1)])).toEqual(["app_exists"]);
});
