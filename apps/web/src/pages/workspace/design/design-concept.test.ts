import { describe, expect, test } from "bun:test";
import type { ProjectArtifact } from "../../../api/types.ts";
import { paneArtifacts } from "../pane/pane-documents.ts";
import { choosableConcepts, reviewedDesign } from "./design-concept.ts";

const item = (
  kind: "design" | "design_option",
  formFactors: string[],
  minute: number,
): ProjectArtifact => {
  const artifactId = `${kind}-${formFactors.join("-")}-${String(minute)}`;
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
      formFactors: formFactors.map((is) => ({
        is,
        sizes: [{ name: "only", width: 100, height: 100 }],
      })),
    },
  };
};

const PHONE = item("design_option", ["phone-app"], 1);
const WATCH = item("design_option", ["watch-app"], 2);
const PHONE_APPROVED = item("design", ["phone-app"], 3);

describe("designs for two form factors", () => {
  test("a review shows the one it names, and the one still waiting once the other is approved", () => {
    const waiting = [PHONE, WATCH];
    const shown = (...args: Parameters<typeof reviewedDesign>) =>
      reviewedDesign(...args)?.files.url;
    expect(shown(waiting, undefined)).toBe(WATCH.artifactId);
    expect(shown(waiting, undefined, "phone-app")).toBe(PHONE.artifactId);
    // The person's last answer approved the phone's option, which is no longer the one to review.
    const one = [...waiting, PHONE_APPROVED];
    expect(shown(one, PHONE.artifactId)).toBe(WATCH.artifactId);
    expect(shown(one, PHONE.artifactId, "phone-app")).toBe(PHONE.artifactId);
    expect(shown(one, PHONE.artifactId, "no-such")).toBe(WATCH.artifactId);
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

  test("two designs in one look say which form factor each is for", () => {
    expect(paneArtifacts([PHONE, WATCH]).map(({ title }) => title)).toEqual([
      "Workbench (phone app)",
      "Workbench (watch app)",
    ]);
    expect(paneArtifacts([PHONE]).map(({ title }) => title)).toEqual([
      "Workbench",
    ]);
  });
});
