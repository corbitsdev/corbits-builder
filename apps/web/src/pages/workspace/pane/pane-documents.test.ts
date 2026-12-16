import { describe, expect, test } from "bun:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import type { ProjectArtifact } from "../../../api/types.ts";
import { wording } from "../../../config.ts";
import {
  useApproveGroup,
  type DocumentApprovalControl,
} from "../documents/approve-group.ts";
import {
  filedArtifact,
  paneArtifacts,
  paneDocument,
  shownDocument,
} from "./pane-documents.ts";

function renderApproveGroup(
  approval: DocumentApprovalControl | undefined,
  viewing: number,
  newest: number,
) {
  let result: ReturnType<typeof useApproveGroup> | undefined;
  function Probe() {
    result = useApproveGroup(approval, viewing, newest);
    return null;
  }
  renderToStaticMarkup(createElement(Probe));
  if (result === undefined) throw new Error("useApproveGroup did not render");
  return result;
}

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

test("a written document revised after its approval stays approved, and the new version is unread", () => {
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
  expect(revised.approved).toBe(true);
  expect(revised.status).toBe(wording.documentStatus.approved(1));
  // The viewer read v1; v2 is new to them, so the tab opens on it unread.
  expect(revised.unread).toBe(true);
  if (revised.approval === undefined) throw new Error("missing approval");
  expect(
    renderApproveGroup({ ...revised.approval, approve: async () => {} }, 2, 2),
  ).toEqual([
    {
      id: "approved",
      label: wording.documentApproval.approvedLabel(1, undefined),
      text: wording.documentApproval.approved(1),
      note: true,
    },
  ]);

  // A plan step's rewrite keeps the approval too.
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
  expect(plannedRewrite.approved).toBe(true);

  // A plain file is approved version by version.
  const file = paneDocument(
    { ...filed("file"), version: 2, approvedVersion: 1 },
    {},
  );
  expect(file.approved).toBe(false);
  expect(file.status).toBe(wording.documentStatus.drafted(2));
  if (file.approval === undefined) throw new Error("missing file approval");
  const fileApprovedVersions: number[] = [];
  const fileControl: DocumentApprovalControl = {
    ...file.approval,
    approve: async (version) => {
      fileApprovedVersions.push(version);
    },
  };
  expect(renderApproveGroup(fileControl, 1, 2)).toEqual([
    {
      id: "approved",
      label: wording.documentApproval.approvedLabel(1, undefined),
      text: wording.documentApproval.approved(1),
      note: true,
    },
  ]);
  const fileV2Group = renderApproveGroup(fileControl, 2, 2);
  expect(fileV2Group).toHaveLength(1);
  expect(fileV2Group[0]?.id).toBe("approve");
  expect(fileV2Group[0]?.text).toBe(wording.documentApproval.approve(2));
  fileV2Group[0]?.onSelect?.();
  expect(fileApprovedVersions).toEqual([2]);
});

test("a written document revised to v2 before first approval offers and approves v2 cleanly, then stays approved at v3", () => {
  const unapprovedV2 = paneDocument(
    {
      ...filed("product_requirements", "44444444-4444-4444-8444-444444444444"),
      title: "Product requirements",
      version: 2,
    },
    { "44444444-4444-4444-8444-444444444444": 1 },
  );
  expect(unapprovedV2.approved).toBe(false);
  expect(unapprovedV2.status).toBe(wording.documentStatus.drafted(2));
  expect(unapprovedV2.unread).toBe(true);
  if (unapprovedV2.approval === undefined) throw new Error("missing approval");
  expect(unapprovedV2.approval).toEqual({
    approvedVersion: undefined,
    approvedAt: undefined,
    once: true,
  });

  const approvedVersions: number[] = [];
  const control: DocumentApprovalControl = {
    ...unapprovedV2.approval,
    approve: async (version) => {
      approvedVersions.push(version);
    },
  };
  // Superseded v1 shows no Approve button once v2 exists.
  expect(renderApproveGroup(control, 1, 2)).toEqual([]);
  // Opening v2 shows Approve v2 and records v2.
  const v2Group = renderApproveGroup(control, 2, 2);
  expect(v2Group).toHaveLength(1);
  expect(v2Group[0]?.id).toBe("approve");
  expect(v2Group[0]?.text).toBe(wording.documentApproval.approve(2));
  expect(v2Group[0]?.label).toBe(wording.documentApproval.approveLabel(2));
  v2Group[0]?.onSelect?.();
  expect(approvedVersions).toEqual([2]);

  // Once v2 is approved, a later v3 stays approved at v2.
  const revisedAfterV2Artifact = {
    ...filed("product_requirements", "44444444-4444-4444-8444-444444444444"),
    title: "Product requirements",
    version: 3,
    approvedVersion: 2,
  };
  const revisedAfterV2 = paneDocument(revisedAfterV2Artifact, {
    "44444444-4444-4444-8444-444444444444": 2,
  });
  expect(revisedAfterV2.approved).toBe(true);
  expect(revisedAfterV2.status).toBe(wording.documentStatus.approved(2));
  expect(revisedAfterV2.unread).toBe(true);
  expect(
    paneDocument(revisedAfterV2Artifact, {
      "44444444-4444-4444-8444-444444444444": 3,
    }).unread,
  ).toBe(false);
  if (revisedAfterV2.approval === undefined)
    throw new Error("missing approval");
  expect(
    renderApproveGroup(
      { ...revisedAfterV2.approval, approve: async () => {} },
      3,
      3,
    ),
  ).toEqual([
    {
      id: "approved",
      label: wording.documentApproval.approvedLabel(2, undefined),
      text: wording.documentApproval.approved(2),
      note: true,
    },
  ]);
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
