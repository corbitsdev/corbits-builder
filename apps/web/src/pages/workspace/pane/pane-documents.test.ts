import { describe, expect, test } from "bun:test";
import type { ProjectArtifact } from "../../../api/types.ts";
import { wording } from "../../../config.ts";
import {
  filedArtifact,
  paneArtifacts,
  paneDocument,
  shownDocument,
} from "./pane-documents.ts";

const filed = (kind: string, artifactId = kind): ProjectArtifact => ({
  artifactId,
  kind,
  title: kind,
  version: 1,
  sha256: "a".repeat(64),
  filedAt: "2026-10-30T12:00:00.000Z",
});

describe("the pane's documents", () => {
  test("the app's source is no document, and each material is a tab of its own", () => {
    const panes = paneArtifacts([
      filed("problem_brief"),
      filed("app"),
      filed("material", "sketch"),
      filed("material", "brand-guide"),
    ]);
    expect(panes.map((item) => item.kind)).toEqual([
      "problem_brief",
      "material:sketch",
      "material:brand-guide",
    ]);
  });

  test("a material's tab resolves back to the material it was filed as", () => {
    const material = filed("material", "sketch");
    const [tab] = paneArtifacts([material]);
    if (tab === undefined) throw new Error("no tab");
    expect(filedArtifact(tab)).toEqual(material);
  });

  test("two plain files keep document approval enabled", () => {
    const panes = paneArtifacts([
      filed("file", "notes-a"),
      filed("file", "notes-b"),
    ]);
    expect(panes.map((item) => item.kind)).toEqual([
      "file:notes-a",
      "file:notes-b",
    ]);
    for (const item of panes) {
      expect(paneDocument(item, {}).approval).toBeDefined();
    }
  });

  test("pre-approval design options stay visible", () => {
    const option: ProjectArtifact = {
      ...filed("design_option", "editorial-opt"),
      title: "Editorial",
      version: 2,
      filedAt: "2026-10-30T12:00:00.000Z",
    };
    const panes = paneArtifacts([option]);
    expect(panes.map((item) => item.artifactId)).toEqual(["editorial-opt"]);
  });

  test("an approved design hides superseded design options filed at or before it", () => {
    const option: ProjectArtifact = {
      ...filed("design_option", "editorial-opt"),
      title: "Editorial",
      version: 2,
      filedAt: "2026-10-30T12:00:00.000Z",
    };
    const approvedDesign: ProjectArtifact = {
      ...filed("design", "editorial-design"),
      title: "Editorial",
      version: 1,
      approvedVersion: 1,
      filedAt: "2026-10-30T12:05:00.000Z",
    };
    const panes = paneArtifacts([option, approvedDesign]);
    expect(panes.map((item) => item.artifactId)).toEqual(["editorial-design"]);
  });

  test("a newer post-approval redesign option stays visible alongside the approved design", () => {
    const superseded: ProjectArtifact = {
      ...filed("design_option", "editorial-opt-1"),
      title: "Editorial",
      version: 2,
      filedAt: "2026-10-30T12:00:00.000Z",
    };
    const approvedDesign: ProjectArtifact = {
      ...filed("design", "editorial-design"),
      title: "Editorial",
      version: 1,
      approvedVersion: 1,
      filedAt: "2026-10-30T12:05:00.000Z",
    };
    const redesign: ProjectArtifact = {
      ...filed("design_option", "editorial-opt-2"),
      title: "Editorial Redesign",
      version: 1,
      filedAt: "2026-10-30T12:10:00.000Z",
    };
    const panes = paneArtifacts([superseded, approvedDesign, redesign]);
    expect(panes.map((item) => item.artifactId)).toEqual([
      "editorial-design",
      "editorial-opt-2",
    ]);
    expect(panes.map((item) => item.kind)).toEqual(["design", "design_option"]);
  });

  test("the latest among multiple approved designs hides an intervening design option", () => {
    const firstDesign: ProjectArtifact = {
      ...filed("design", "design-1"),
      approvedVersion: 1,
      filedAt: "2026-10-30T12:00:00.000Z",
    };
    const interveningOption: ProjectArtifact = {
      ...filed("design_option", "opt-2"),
      filedAt: "2026-10-30T12:05:00.000Z",
    };
    const secondDesign: ProjectArtifact = {
      ...filed("design", "design-2"),
      approvedVersion: 1,
      filedAt: "2026-10-30T12:10:00.000Z",
    };
    const panes = paneArtifacts([firstDesign, interveningOption, secondDesign]);
    expect(panes.map((item) => item.artifactId)).toEqual([
      "design-1",
      "design-2",
    ]);
  });

  test("an approved design with an equal filedAt hides the design option", () => {
    const timestamp = "2026-10-30T12:05:00.000Z";
    const option: ProjectArtifact = {
      ...filed("design_option", "editorial-opt"),
      filedAt: timestamp,
    };
    const approvedDesign: ProjectArtifact = {
      ...filed("design", "editorial-design"),
      approvedVersion: 1,
      filedAt: timestamp,
    };
    const panes = paneArtifacts([option, approvedDesign]);
    expect(panes.map((item) => item.artifactId)).toEqual(["editorial-design"]);
  });

  test("an unapproved design does not hide design options", () => {
    const option: ProjectArtifact = {
      ...filed("design_option", "editorial-opt"),
      filedAt: "2026-10-30T12:00:00.000Z",
    };
    const unapprovedDesign: ProjectArtifact = {
      ...filed("design", "editorial-design"),
      version: 2,
      approvedVersion: 1,
      filedAt: "2026-10-30T12:05:00.000Z",
    };
    const panes = paneArtifacts([option, unapprovedDesign]);
    expect(panes.map((item) => item.artifactId)).toEqual([
      "editorial-opt",
      "editorial-design",
    ]);
  });

  test("an unparseable filedAt on one approved design does not poison a valid approved design", () => {
    const invalidDesign: ProjectArtifact = {
      ...filed("design", "design-invalid"),
      approvedVersion: 1,
      filedAt: "not-a-date",
    };
    const validDesign: ProjectArtifact = {
      ...filed("design", "design-valid"),
      approvedVersion: 1,
      filedAt: "2026-10-30T12:05:00.000Z",
    };
    const option: ProjectArtifact = {
      ...filed("design_option", "editorial-opt"),
      filedAt: "2026-10-30T12:00:00.000Z",
    };
    const panes = paneArtifacts([invalidDesign, validDesign, option]);
    expect(panes.map((item) => item.artifactId)).toEqual([
      "design-invalid",
      "design-valid",
    ]);
  });
});

test("a document revised after the person approved it shows as drafted until the new version is approved", () => {
  const revised = paneDocument(
    {
      artifactId: "44444444-4444-4444-8444-444444444444",
      kind: "product_requirements",
      title: "Product requirements",
      version: 2,
      sha256: "0".repeat(64),
      filedAt: new Date(20).toISOString(),
      approvedVersion: 1,
    },
    { "44444444-4444-4444-8444-444444444444": 1 },
  );
  expect(revised.approved).toBe(false);
  expect(revised.status).toBe(wording.documentStatus.drafted(2));
  expect(revised.status).not.toContain("v1");
  // The viewer read v1; v2 is new to them, so the tab opens on it unread.
  expect(revised.unread).toBe(true);

  // Approving v2 marks the current version approved.
  const reapproved = paneDocument(
    {
      artifactId: "44444444-4444-4444-8444-444444444444",
      kind: "product_requirements",
      title: "Product requirements",
      version: 2,
      sha256: "0".repeat(64),
      filedAt: new Date(20).toISOString(),
      approvedVersion: 2,
    },
    { "44444444-4444-4444-8444-444444444444": 2 },
  );
  expect(reapproved.approved).toBe(true);
  expect(reapproved.status).toBe(wording.documentStatus.approved(2));
  expect(reapproved.unread).toBe(false);

  // A document rewritten by a plan step after v1 was approved shows as drafted until v2 is approved.
  const plannedRewrite = paneDocument(
    {
      artifactId: "44444444-4444-4444-8444-444444444444",
      kind: "product_requirements",
      title: "Product requirements",
      version: 2,
      sha256: "0".repeat(64),
      filedAt: new Date(20).toISOString(),
      approvedVersion: 1,
      writtenFor: {
        step: "revise",
        version: 2,
        at: new Date(20).toISOString(),
      },
    },
    { "44444444-4444-4444-8444-444444444444": 1 },
  );
  expect(plannedRewrite.approved).toBe(false);
  expect(plannedRewrite.status).toBe(wording.documentStatus.drafted(2));
});

describe("a document as an approval lists it", () => {
  const brief = filed("problem_brief");
  const loaded = (mediaType: string, content: string) =>
    ({
      status: "ready",
      document: {
        ...brief,
        mediaType,
        content,
        before: null,
        versions: [],
      },
    }) as const;

  test("a written document carries its In short section once its body has loaded", () => {
    const body =
      "# Problem brief\n\n## In short\n\nA weather app for cyclists.\n\n## Detail\n\nMore.";
    expect(
      shownDocument(brief, loaded("text/markdown", body)).summary,
    ).toContain("A weather app for cyclists.");
  });

  test("before its body loads, or when it is not written text, it carries no summary", () => {
    expect(shownDocument(brief, undefined)).toBe(brief);
    expect(shownDocument(brief, { status: "loading" })).toBe(brief);
    expect(shownDocument(brief, loaded("application/json", "{}"))).toBe(brief);
  });
});
