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
  const written = (approvedVersion: number, version = 2) => ({
    ...filed("product_requirements", version, approvedVersion),
    writtenFor: { step: "requirements", version: 2, at: "2026-01-02" },
  });
  expect([...personFacts([written(1)])]).toEqual([]);
  expect([...personFacts([written(2)])]).toEqual([
    "approved:product_requirements",
  ]);
  expect(stepApprovals([written(1)])).toEqual([
    { step: "requirements", fact: "approved:product_requirements" },
  ]);
  // An outside-plan revision after approval leaves the document approved and clears stepApprovals.
  expect([...personFacts([written(2, 3)])]).toEqual([
    "approved:product_requirements",
  ]);
  expect(stepApprovals([written(2, 3)])).toEqual([]);
  // Non-approvable artifacts such as the built app never wait on approval.
  expect(
    stepApprovals([
      {
        ...filed("app", 1),
        writtenFor: { step: "build", version: 1, at: "2026-01-02" },
      },
    ]),
  ).toEqual([]);
});

test("an option a plan step's run wrote after the design was chosen puts the choice to the person again", () => {
  const design = {
    ...filed("design", 1, 1),
    filedAt: "2026-01-02T10:00:00.000Z",
  };
  const option = (step: string, at: string) => ({
    ...filed("design_option", 1),
    writtenFor: { step, version: 1, at },
  });
  // Equivalent ISO timestamps must not treat the option as written after the chosen design.
  expect([
    ...personFacts([design, option("earlier", "2026-01-02T10:00:00Z")]),
  ]).toEqual(["design_chosen"]);
  expect(
    stepApprovals([design, option("earlier", "2026-01-02T10:00:00Z")]),
  ).toEqual([]);
  expect([
    ...personFacts([design, option("newer", "2026-01-03T00:00:00Z")]),
  ]).toEqual([]);
  expect(
    stepApprovals([
      design,
      option("earlier", "2026-01-01T00:00:00Z"),
      option("newer", "2026-01-03T00:00:00Z"),
    ]),
  ).toEqual([{ step: "newer", fact: "design_chosen" }]);
  expect(stepApprovals([option("first", "2026-01-01T00:00:00Z")])).toEqual([
    { step: "first", fact: "design_chosen" },
  ]);
  // An outside-plan design tweak (v2 while v1 was approved) keeps earlier options settled, while an
  // option written after that approval still waits on the person.
  const tweaked = {
    ...filed("design", 2, 1),
    filedAt: "2026-01-03T10:00:00.000Z",
    approvedAt: "2026-01-02T10:00:00.000Z",
  };
  expect(
    stepApprovals([
      tweaked,
      option("earlier", "2026-01-01T00:00:00Z"),
      option("after-approval", "2026-01-02T12:00:00Z"),
    ]),
  ).toEqual([{ step: "after-approval", fact: "design_chosen" }]);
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
