import { expect, test } from "bun:test";
import type { ProjectArtifact } from "@corbits-builder/client";
import { wording } from "../../../config.ts";
import { reviewApproval, reviewedArtifact } from "./design-concept.ts";

const filed = (
  kind: string,
  version: number,
  approvedVersion?: number,
): ProjectArtifact => ({
  artifactId: `${kind}-1`,
  kind,
  title: "Calm",
  version,
  sha256: "a".repeat(64),
  filedAt: "2026-11-20T10:00:00.000Z",
  ...(approvedVersion === undefined ? {} : { approvedVersion }),
});

test("only a concept's option is approved on a review screen", () => {
  expect(reviewApproval(filed("design_option", 1))).toEqual({
    option: "design_option-1",
  });
});

test("the filed design says why it is not approved there: approved already, or no option to choose", () => {
  expect(reviewApproval(filed("design", 2, 2))).toEqual({
    unavailable: wording.designReview.approved,
  });
  expect(reviewApproval(filed("design", 3, 2))).toEqual({
    unavailable: wording.designReview.noOption,
  });
});

test("a review shows the option filed last, whatever order the hub lists them in", () => {
  const first = {
    ...filed("design_option", 1),
    artifactId: "flour-and-ink",
    filedAt: "2026-12-09T08:45:00.000Z",
  };
  const second = {
    ...filed("design_option", 1),
    artifactId: "corner-bakery",
    filedAt: "2026-12-09T08:49:00.000Z",
  };
  expect(reviewedArtifact([second, first])?.artifactId).toBe("corner-bakery");
  expect(reviewedArtifact([first, second])?.artifactId).toBe("corner-bakery");
});
