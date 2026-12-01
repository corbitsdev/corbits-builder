import { type } from "arktype";
import { base64Decode } from "@intx/types";
import {
  ApprovalPackageBundle,
  DesignBundle,
  PackageAssignmentRecord,
  type ApprovalPackageSource,
} from "@corbits-builder/schemas/artifact";
import { downloadName } from "@corbits-builder/schemas/download-name";
import { packageReadme } from "../config/approval-rounds.ts";
import { parseJson } from "../lib/json.ts";
import { ProjectError, type ProjectErrorIssue } from "../projects/errors.ts";

export const APPROVAL_PACKAGE_KIND = "approval_package";

// An approval package summarizes planning and design documents for stakeholders; the built app and
// earlier approval packages are never pinned as package sources.
export const EXCLUDED_PACKAGE_SOURCE_KINDS = new Set([
  "app",
  "approval_package",
]);

const SECRET_PATTERNS: readonly { label: string; pattern: RegExp }[] = [
  {
    label: "api_key",
    pattern:
      /(?:sk-ant-[A-Za-z0-9_-]{20,}|sk-[A-Za-z0-9_-]{20,}|AKIA[0-9A-Z]{16}|ghp_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}|xai-[A-Za-z0-9_-]{20,}|AIza[0-9A-Za-z_-]{35})/,
  },
  {
    label: "private_key",
    pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  },
  {
    label: "demo_login",
    pattern: /demoLogin/,
  },
  {
    label: "live_app_url",
    pattern: /http:\/\/(?:127\.0\.0\.1|localhost):/,
  },
];

const DATA_URL_PREFIX = /^data:[^;,]*;base64,/;
const DESIGN_KINDS = new Set(["design", "design_option"]);

const Bytes = type.instanceOf(Uint8Array<ArrayBuffer>);
const DesignMarkdown = type({ files: { "DESIGN.md": "string" } });

export const PackageDocument = type({
  kind: "string",
  title: "string",
  version: "number",
  sha256: "string",
  content: "string",
});
export type PackageDocument = typeof PackageDocument.infer;

export const PackageAssemblyInput = type({
  projectTitle: "string",
  title: "string",
  version: "number",
  sha256: "string",
  content: "string",
  projectDocuments: PackageDocument.array(),
});
export type PackageAssemblyInput = typeof PackageAssemblyInput.infer;

export const PackageReviewer = type({ name: "string", persona: "string" });
export type PackageReviewer = typeof PackageReviewer.infer;

export const DeckOutputs = type({ pptx: Bytes, pdf: Bytes });
export type DeckOutputs = typeof DeckOutputs.infer;

const PackageEntry = type({ path: "string", data: type.or("string", Bytes) });

export const PackageContents = type({
  filename: "string",
  entries: PackageEntry.array(),
});
export type PackageContents = typeof PackageContents.infer;

export type StoredPackageSource = {
  kind: string;
  version: number;
  sha256: string;
  approved?: boolean;
};

export type StoredSourceReader = (
  artifactId: string,
  version: number,
) => Promise<StoredPackageSource | undefined>;

export type SealedPackageAssignment = {
  audience: string;
  decisionNeeded?: string;
  sources: readonly {
    artifactId: string;
    kind: string;
    version: number;
    sha256: string;
  }[];
};

/**
 * The assignment a run that files a package was given, from the record its start kept for it; a run
 * whose record holds none files no package.
 */
export function sealedAssignment(
  runId: string,
  record: unknown,
): SealedPackageAssignment {
  const kept = PackageAssignmentRecord(record);
  if (kept instanceof type.errors)
    throw new ProjectError(403, "approval_package_assignment_mismatch", {
      runId,
    });
  return kept.assignment;
}

function scanSectionForSecrets(
  path: string,
  text: string,
): ProjectErrorIssue[] {
  const issues: ProjectErrorIssue[] = [];
  for (const { label, pattern } of SECRET_PATTERNS) {
    if (pattern.test(text)) issues.push({ path, message: label });
  }
  return issues;
}

export function scanApprovalPackageForSecrets(
  bundle: ApprovalPackageBundle,
): void {
  const manifestText = [
    bundle.manifest.audience,
    bundle.manifest.decisionNeeded,
    bundle.manifest.tone,
    bundle.manifest.length,
    ...bundle.manifest.sources.map((source) => source.title),
  ].join("\n");
  const issues: ProjectErrorIssue[] = [
    ...scanSectionForSecrets("manifest", manifestText),
    ...scanSectionForSecrets("deck", JSON.stringify(bundle.deck)),
  ];
  if (bundle.documents !== undefined) {
    for (const [name, content] of Object.entries(bundle.documents)) {
      issues.push(...scanSectionForSecrets(`documents/${name}`, content));
    }
  }
  if (issues.length > 0)
    throw new ProjectError(422, "package_contains_secret", issues);
}

export function parseApprovalPackageBundle(
  content: string,
): ApprovalPackageBundle {
  const bundle = ApprovalPackageBundle(parseJson(content));
  if (bundle instanceof type.errors)
    throw new ProjectError(400, "invalid_approval_package", {
      issues: bundle.summary,
    });
  return bundle;
}

async function verifySourcePin(
  source: ApprovalPackageSource,
  readSource: StoredSourceReader,
  path: string,
): Promise<void> {
  const stored = await readSource(source.artifactId, source.version);
  if (
    stored === undefined ||
    stored.kind !== source.kind ||
    stored.version !== source.version ||
    stored.sha256 !== source.sha256
  )
    throw new ProjectError(422, "invalid_package_source", [
      {
        path,
        message: `${source.artifactId}@${String(source.version)}`,
      },
    ]);
  if (stored.approved === false)
    throw new ProjectError(422, "unapproved_package_source", [
      {
        path,
        message: `${source.kind}@${String(source.version)}`,
      },
    ]);
}

function verifySealedAssignment(
  bundle: ApprovalPackageBundle,
  sealed: SealedPackageAssignment,
): void {
  if (bundle.manifest.audience.trim() !== sealed.audience.trim()) {
    throw new ProjectError(422, "package_assignment_mismatch", [
      {
        path: "manifest.audience",
        message: `expected ${sealed.audience}`,
      },
    ]);
  }
  if (
    sealed.decisionNeeded !== undefined &&
    bundle.manifest.decisionNeeded.trim() !== sealed.decisionNeeded.trim()
  ) {
    throw new ProjectError(422, "package_assignment_mismatch", [
      {
        path: "manifest.decisionNeeded",
        message: `expected ${sealed.decisionNeeded}`,
      },
    ]);
  }
  const actualKeys = bundle.manifest.sources.map(
    (s) => `${s.artifactId}:${s.kind}:${String(s.version)}:${s.sha256}`,
  );
  const expectedKeys = sealed.sources.map(
    (s) => `${s.artifactId}:${s.kind}:${String(s.version)}:${s.sha256}`,
  );
  if (
    actualKeys.length !== expectedKeys.length ||
    actualKeys.some((key, idx) => key !== expectedKeys[idx])
  ) {
    throw new ProjectError(422, "package_assignment_mismatch", [
      {
        path: "manifest.sources",
        message: "sources do not match the approved hand-off selection",
      },
    ]);
  }
}

export async function validateApprovalPackage(
  input: string | ApprovalPackageBundle,
  readSource: StoredSourceReader,
  sealedAssignment?: SealedPackageAssignment,
): Promise<ApprovalPackageBundle> {
  let bundle = input;
  if (typeof bundle === "string") bundle = parseApprovalPackageBundle(bundle);
  for (const source of bundle.manifest.sources) {
    if (EXCLUDED_PACKAGE_SOURCE_KINDS.has(source.kind))
      throw new ProjectError(422, "excluded_package_source_kind", [
        { path: "manifest.sources", message: source.kind },
      ]);
  }
  scanApprovalPackageForSecrets(bundle);
  if (sealedAssignment !== undefined) {
    verifySealedAssignment(bundle, sealedAssignment);
  }
  for (const source of bundle.manifest.sources)
    await verifySourcePin(source, readSource, "manifest.sources");
  return bundle;
}

function base64PaddingBytes(encoded: string): number {
  if (encoded.endsWith("==")) return 2;
  if (encoded.endsWith("=")) return 1;
  return 0;
}

function base64ByteLength(encoded: string): number {
  return Math.max(
    0,
    Math.floor((encoded.length * 3) / 4) - base64PaddingBytes(encoded),
  );
}

// Agents reading an approval_package need its manifest, deck structure and markdown documents, not
// megabytes of base64 binary that would trip the tool-output size cap.
export function stripApprovalPackageBinaries(content: string): string {
  const bundle = ApprovalPackageBundle(parseJson(content));
  if (bundle instanceof type.errors) return content;
  const { pptxBase64, pdfBase64, ...rest } = bundle;
  return JSON.stringify({
    ...rest,
    pptxBytes: base64ByteLength(pptxBase64),
    pdfBytes: base64ByteLength(pdfBase64),
  });
}

function isSafeRelativePath(path: string): boolean {
  return (
    path !== "" &&
    !path.startsWith("/") &&
    !path.includes("\\") &&
    !path.split("/").includes("..")
  );
}

function decodeBinaryField(value: string): Uint8Array<ArrayBuffer> {
  const decoded = base64Decode(value.replace(DATA_URL_PREFIX, ""));
  const copy = new Uint8Array(new ArrayBuffer(decoded.byteLength));
  copy.set(decoded);
  return copy;
}

function decodeDeckOutputs(bundle: ApprovalPackageBundle): DeckOutputs {
  return {
    pptx: decodeBinaryField(bundle.pptxBase64),
    pdf: decodeBinaryField(bundle.pdfBase64),
  };
}

// A design is filed as a bundle of files; the package carries only its DESIGN.md.
function extractDocumentMarkdown(kind: string, content: string): string {
  const raw = parseJson(content);
  const design = DesignMarkdown(raw);
  if (design instanceof type.errors) return content;
  if (DESIGN_KINDS.has(kind) || !(DesignBundle(raw) instanceof type.errors))
    return design.files["DESIGN.md"];
  return content;
}

function normalizeDocumentPath(name: string): string {
  let path = name;
  if (!path.endsWith(".md")) path = `${path}.md`;
  if (!path.startsWith("documents/")) path = `documents/${path}`;
  return path;
}

function extractSupportingDocuments(
  bundle: ApprovalPackageBundle,
  projectDocuments: readonly PackageDocument[],
): PackageContents["entries"] {
  const documents = new Map<string, string>();
  if (bundle.documents !== undefined) {
    for (const [name, content] of Object.entries(bundle.documents)) {
      if (name === "app") continue;
      const path = normalizeDocumentPath(name);
      if (isSafeRelativePath(path))
        documents.set(path, extractDocumentMarkdown(name, content));
    }
  }
  for (const source of bundle.manifest.sources) {
    if (EXCLUDED_PACKAGE_SOURCE_KINDS.has(source.kind)) continue;
    const path = `documents/${source.kind}.md`;
    if (documents.has(path) || !isSafeRelativePath(path)) continue;
    const matched = projectDocuments.find(
      (doc) =>
        doc.kind === source.kind &&
        doc.version === source.version &&
        doc.sha256 === source.sha256,
    );
    if (matched !== undefined)
      documents.set(
        path,
        extractDocumentMarkdown(source.kind, matched.content),
      );
  }
  return [...documents.entries()]
    .sort(([left], [right]) => left.localeCompare(right))
    .map(([path, data]) => ({ path, data }));
}

function buildPackageFilename(
  pkg: PackageAssemblyInput,
  reviewer: PackageReviewer | undefined,
): string {
  if (reviewer === undefined || reviewer.name.trim() === "") {
    const name = downloadName(
      pkg.projectTitle,
      ["package", `v${String(pkg.version)}`],
      "package",
    );
    return `${name}.zip`;
  }
  const name = downloadName(
    pkg.projectTitle.toLowerCase(),
    [
      "approval-package-for",
      reviewer.name.toLowerCase(),
      reviewer.persona.toLowerCase(),
    ],
    "package",
  );
  return `${name}.zip`;
}

export function assembleApprovalPackage(
  pkg: PackageAssemblyInput,
  reviewer?: PackageReviewer,
): PackageContents {
  const bundle = parseApprovalPackageBundle(pkg.content);
  const deck = decodeDeckOutputs(bundle);
  const documents = extractSupportingDocuments(bundle, pkg.projectDocuments);
  const readme: Parameters<typeof packageReadme>[0] = {
    projectTitle: pkg.projectTitle,
    packageTitle: pkg.title,
    version: pkg.version,
    audience: bundle.manifest.audience,
    decision: bundle.manifest.decisionNeeded,
    sources: bundle.manifest.sources,
    documents: documents.map((entry) => entry.path),
  };
  const manifest: Record<string, unknown> = {
    version: pkg.version,
    sha256: pkg.sha256,
  };
  if (reviewer !== undefined) {
    readme.reviewer = reviewer;
    manifest.reviewer = { name: reviewer.name, persona: reviewer.persona };
  }
  Object.assign(manifest, bundle.manifest);
  return {
    filename: buildPackageFilename(pkg, reviewer),
    entries: [
      { path: "README.md", data: packageReadme(readme) },
      { path: "manifest.json", data: JSON.stringify(manifest, null, 2) },
      { path: "deck.pptx", data: deck.pptx },
      { path: "deck.pdf", data: deck.pdf },
      ...documents,
    ],
  };
}
