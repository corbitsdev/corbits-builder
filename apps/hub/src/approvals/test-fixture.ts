import { base64Encode } from "@intx/types";
import type { ApprovalPackageBundle } from "@corbits-builder/schemas/artifact";
import type { StoredPackageVersion } from "./approval-rounds.ts";

export const BRIEF_ID = "11111111-1111-4111-8111-111111111111";
export const BRIEF_SHA = "a".repeat(64);
export const REQUIREMENTS_ID = "22222222-2222-4222-8222-222222222222";
export const REQUIREMENTS_SHA = "b".repeat(64);
export const PACKAGE_SHA = "c".repeat(64);
export const PPTX_BYTES = new TextEncoder().encode("fake-pptx-binary");
export const PDF_BYTES = new TextEncoder().encode("fake-pdf-binary-data");
export const SUMMARY_MARKDOWN = "# Executive Summary\n\nReady for build.";
export const BRIEF_MARKDOWN = "# Problem Brief\n\nPinned scope.";
export const REQUIREMENTS_MARKDOWN = "# Requirements\n\nPinned requirements.";

export function validBundle(
  overrides: Partial<ApprovalPackageBundle> = {},
): ApprovalPackageBundle {
  return {
    manifest: {
      audience: "Product steering committee",
      decisionNeeded: "Approve scope and architecture for version 1",
      tone: "Executive concise",
      length: "5 slides",
      sources: [
        {
          artifactId: BRIEF_ID,
          kind: "problem_brief",
          title: "Problem Brief",
          version: 2,
          sha256: BRIEF_SHA,
        },
        {
          artifactId: REQUIREMENTS_ID,
          kind: "product_requirements",
          title: "Product Requirements",
          version: 1,
          sha256: REQUIREMENTS_SHA,
        },
      ],
    },
    deck: {
      theme: {
        colors: {
          primary: "#6D28D9",
          secondary: "#0EA5E9",
          accent: "#F59E0B",
          background: "#FFFFFF",
          text: "#1B1B1F",
          muted: "#6B7280",
        },
        fonts: { heading: "Georgia", body: "Inter" },
      },
      slides: [
        {
          layout: "title",
          title: "Weather Forecast Hub",
          subtitle: "Approval Package",
          notes: "Walk through key decisions.",
        },
      ],
    },
    pptxBase64: base64Encode(PPTX_BYTES),
    pdfBase64: base64Encode(PDF_BYTES),
    documents: {
      "executive-summary.md": SUMMARY_MARKDOWN,
    },
    ...overrides,
  };
}

export function makePackageFixture(
  overrides: Partial<StoredPackageVersion> = {},
): StoredPackageVersion {
  const { documents: _documents, ...bundle } = validBundle({
    manifest: {
      audience: "Executive committee",
      decisionNeeded: "Approve Q3 rollout budget",
      tone: "concise",
      length: "short",
      sources: [
        {
          artifactId: "art_brief_1",
          kind: "brief",
          title: "Product Brief",
          version: 2,
          sha256: BRIEF_SHA,
        },
        {
          artifactId: "art_req_1",
          kind: "requirements",
          title: "Requirements",
          version: 1,
          sha256: REQUIREMENTS_SHA,
        },
      ],
    },
    deck: {
      theme: {},
      slides: [{ layout: "title", title: "Executive Approval Package" }],
    },
    pdfBase64: `data:application/pdf;base64,${base64Encode(PDF_BYTES)}`,
  });
  return {
    projectTitle: "Acme Portal",
    artifactId: "art_pkg_1",
    version: 1,
    latestVersion: 1,
    sha256: PACKAGE_SHA,
    title: "Executive Approval Package",
    content: JSON.stringify(bundle),
    projectDocuments: [
      {
        kind: "brief",
        title: "Product Brief",
        version: 2,
        sha256: BRIEF_SHA,
        content: "# Product Brief\n\nApproved brief content.",
      },
      {
        kind: "requirements",
        title: "Requirements",
        version: 1,
        sha256: REQUIREMENTS_SHA,
        content: "# Requirements\n\nApproved requirements content.",
      },
    ],
    ...overrides,
  };
}
