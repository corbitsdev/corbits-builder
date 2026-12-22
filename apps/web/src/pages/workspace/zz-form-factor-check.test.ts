import { expect, test } from "bun:test";
import type { ProjectArtifact } from "../../api/types.ts";
import { coverArtifact } from "../projects/project-cover.model.ts";
import { choosableConcepts, reviewedDesign } from "./design/design-concept.ts";
import { paneArtifacts } from "./pane/pane-documents.ts";

const item = (kind: string, title: string, minute: number, approved = false) =>
  ({
    artifactId: `${kind}-${title}`,
    kind,
    title,
    version: 1,
    sha256: "0".repeat(64),
    filedAt: `2026-01-01T00:0${String(minute)}:00.000Z`,
    files: { url: `http://x/${title}/1/`, title },
    ...(approved ? { approvedVersion: 1 } : {}),
  }) as unknown as ProjectArtifact;

test("web app: desktop approved while a phone option still waits", () => {
  const waiting = [
    item("design_option", "Desktop", 1),
    item("design_option", "Phone", 2),
    item("design", "Desktop", 3, true),
  ];
  console.log(
    "W pane shows:",
    paneArtifacts(waiting).map((a) => `${a.kind} ${a.title}`),
  );
  console.log("W side-by-side ideas:", choosableConcepts(waiting).length);
  console.log("W review opens:", reviewedDesign(waiting, undefined)?.files.url);
  const both = [...waiting, item("design", "Phone", 4, true)];
  console.log(
    "W pane with both:",
    paneArtifacts(both).map((a) => `${a.kind} ${a.title} ${a.kind}`),
  );
  console.log("W cover:", coverArtifact(both)?.title);
  expect(coverArtifact(both)?.title).toBe("Desktop");
});
