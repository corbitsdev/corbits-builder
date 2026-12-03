import { expect, test } from "bun:test";
import type { ProjectArtifact } from "@corbits-builder/client";
import { DESIGN_OPTION } from "./design-concept.ts";
import { designConcepts } from "./design-concepts.model.ts";

const HASH_NEW = "b".repeat(64);
const HASH_OLD = "a".repeat(64);

const OPTION: ProjectArtifact = {
  artifactId: "option-1",
  kind: DESIGN_OPTION,
  title: "Editorial",
  version: 2,
  sha256: HASH_NEW,
  filedAt: "2026-11-20T10:00:00.000Z",
};

const approvedDesign = (
  overrides?: Partial<ProjectArtifact>,
): ProjectArtifact => ({
  ...OPTION,
  artifactId: "design-1",
  kind: "design",
  version: 1,
  approvedVersion: 1,
  sha256: HASH_OLD,
  ...overrides,
});

const CASES: readonly [string, ProjectArtifact, boolean][] = [
  ["reused title with new hash", approvedDesign(), false],
  [
    "matching hash while approved",
    approvedDesign({ version: 3, approvedVersion: 3, sha256: HASH_NEW }),
    true,
  ],
  [
    "stale approval",
    approvedDesign({ version: 2, approvedVersion: 1, sha256: HASH_NEW }),
    false,
  ],
];

test.each(CASES)("%s", (_name, design, expected) => {
  const [concept] = designConcepts([OPTION], [], () => "bundle", design);
  if (expected) {
    expect(concept?.chosen).toBe(true);
    return;
  }
  expect(concept?.chosen).toBeUndefined();
});
