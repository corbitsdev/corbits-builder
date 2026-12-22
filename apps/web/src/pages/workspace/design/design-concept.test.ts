import { describe, expect, test } from "bun:test";
import type { ProjectArtifact } from "../../../api/types.ts";
import { paneArtifacts } from "../pane/pane-documents.ts";
import { choosableConcepts, reviewedDesigns } from "./design-concept.ts";

const item = (
  kind: "design" | "design_option",
  is: string,
  minute: number,
): ProjectArtifact => {
  const artifactId = `${kind}-${is}-${String(minute)}`;
  return {
    artifactId,
    kind,
    title: "Workbench",
    version: 1,
    sha256: "0".repeat(64),
    filedAt: `2026-01-01T00:0${String(minute)}:00.000Z`,
    ...(kind === "design" ? { approvedVersion: 1 } : {}),
    files: {
      url: artifactId,
      download: "zip",
      formFactors: [{ is, sizes: [{ name: "only", width: 100, height: 100 }] }],
    },
  };
};

const PHONE = item("design_option", "phone-app", 1);
const WATCH = item("design_option", "watch-app", 2);
const PHONE_APPROVED = item("design", "phone-app", 3);

describe("designs for two form factors", () => {
  test("a review of them all has one design for each form factor: the pick, else the newest", () => {
    const shown = (...args: Parameters<typeof reviewedDesigns>) =>
      reviewedDesigns(...args).map(({ files }) => files.url);
    const another = item("design_option", "phone-app", 4);
    const all = [PHONE, WATCH, another];
    expect(shown([PHONE, WATCH], undefined)).toEqual([
      PHONE.artifactId,
      WATCH.artifactId,
    ]);
    expect(shown(all, undefined)).toEqual([
      another.artifactId,
      WATCH.artifactId,
    ]);
    expect(shown(all, PHONE.artifactId)).toEqual([
      PHONE.artifactId,
      WATCH.artifactId,
    ]);
  });

  test("approving one keeps the other's option in the pane and among the ideas", () => {
    const one = [PHONE, WATCH, PHONE_APPROVED];
    expect(paneArtifacts(one).map(({ artifactId }) => artifactId)).toEqual([
      WATCH.artifactId,
      PHONE_APPROVED.artifactId,
    ]);
    expect(choosableConcepts(one).map(({ files }) => files.url)).toEqual([
      WATCH.artifactId,
    ]);
  });
});
