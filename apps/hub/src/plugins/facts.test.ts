import { expect, test } from "bun:test";
import { awaitingApproval } from "../config/preferences.ts";
import { personFacts, projectFacts, stepApprovals } from "./facts.ts";

type FiledFixture = {
  kind: string;
  version: number;
  filedAt?: string;
  approvedVersion?: number;
  writtenFor?: { step: string; version: number; at: string };
};

function filed(
  kind: string,
  version: number,
  approvedVersion?: number,
  extra?: Pick<FiledFixture, "filedAt" | "writtenFor">,
): FiledFixture {
  const item: FiledFixture = { kind, version };
  if (approvedVersion !== undefined) item.approvedVersion = approvedVersion;
  if (extra?.filedAt !== undefined) item.filedAt = extra.filedAt;
  if (extra?.writtenFor !== undefined) item.writtenFor = extra.writtenFor;
  return item;
}

const facts = (
  artifacts: ReturnType<typeof filed>[],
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

test("a plan-step rewrite re-opens the approval gate while an unplanned rewrite does not", () => {
  const stepOne = { step: "s1", version: 1, at: "2026-01-01T00:00:00.000Z" };
  const stepTwo = { step: "s2", version: 2, at: "2026-01-01T01:00:00.000Z" };
  // Unplanned v2 after v1 was approved keeps the document approved.
  const unplanned = filed("product_requirements", 2, 1, {
    writtenFor: stepOne,
  });
  expect(facts([unplanned])).toEqual([
    "approved:product_requirements",
    "filed:product_requirements",
  ]);
  expect(awaitingApproval([unplanned], {})).toEqual([]);
  expect([...stepApprovals([unplanned]).entries()]).toEqual([]);

  // Planned v2 written by step s2 re-opens the gate and maps approval to s2.
  const planned = filed("product_requirements", 2, 1, { writtenFor: stepTwo });
  expect(facts([planned])).toEqual(["filed:product_requirements"]);
  expect([...personFacts([planned])]).toEqual([]);
  expect(awaitingApproval([planned], {}).map((item) => item.kind)).toEqual([
    "product_requirements",
  ]);
  expect([...stepApprovals([planned]).entries()]).toEqual([
    ["s2", ["approved:product_requirements"]],
  ]);

  // Approving v2 closes the gate and clears stepApprovals.
  const reapproved = filed("product_requirements", 2, 2, {
    writtenFor: stepTwo,
  });
  expect(facts([reapproved])).toEqual([
    "approved:product_requirements",
    "filed:product_requirements",
  ]);
  expect([...stepApprovals([reapproved]).entries()]).toEqual([]);
});

test("a newer plan-step design option clears design_chosen and maps only the new filing step", () => {
  const firstOption = filed("design_option", 1, undefined, {
    writtenFor: {
      step: "design-1",
      version: 1,
      at: "2026-01-01T00:00:00.000Z",
    },
  });
  const chosenDesign = filed("design", 1, 1, {
    filedAt: "2026-01-01T00:05:00.000Z",
  });
  expect(facts([firstOption, chosenDesign])).toEqual([
    "design_chosen",
    "filed:design_option",
  ]);
  expect([...stepApprovals([firstOption, chosenDesign]).entries()]).toEqual([]);

  const secondOption = filed("design_option", 1, undefined, {
    writtenFor: {
      step: "design-2",
      version: 1,
      at: "2026-01-01T01:00:00.000Z",
    },
  });
  expect(facts([firstOption, chosenDesign, secondOption])).toEqual([
    "filed:design_option",
  ]);
  expect([...personFacts([firstOption, chosenDesign, secondOption])]).toEqual(
    [],
  );
  expect([
    ...stepApprovals([firstOption, chosenDesign, secondOption]).entries(),
  ]).toEqual([["design-2", ["design_chosen"]]]);
});
