import { type } from "arktype";
import { OpenQuestions } from "./questions.ts";
import { ApproachesMeta } from "./approaches.ts";
import { FailedRun, InFlightRun } from "./artifact-runs.ts";

export {
  CHECK_MS,
  CheckList,
  CheckRan,
  CheckRecord,
  CheckRun,
  FailedRun,
  InFlightRun,
  ProjectRun,
  ProjectRuns,
  RunAction,
  RunActionStart,
  RunProgress,
} from "./artifact-runs.ts";

const text = type("string > 0").atMostLength(512);
const sha256 = /^[a-f0-9]{64}$/;

// The documents with a writer, fields and a template of their own.
export const WriterDocumentKind = type("'product_requirements' | 'build_plan'");
export type WriterDocumentKind = typeof WriterDocumentKind.infer;
// What no model writes as text. A design concept's option is filed from the designer's workspace
// by check_design, the design by the person's choice among the options, the app from the
// coder's workspace each time check-app passes, and the approval package by file_package.
export const BUNDLE_KINDS = [
  "design",
  "design_option",
  "app",
  "approval_package",
] as const;
const BUNDLE_KIND_SET: ReadonlySet<string> = new Set(BUNDLE_KINDS);
export const isBundleKind = (kind: string) => BUNDLE_KIND_SET.has(kind);
// A file the person attached to the project, filed under its filename; attaching the same name
// again files its next version. A text file's content is its text, any other file's a base64
// data: URL.
export const MATERIAL_KIND = "material";
// Any kind a model writes as text: a short slug, the known kinds among them. A kind the server does not
// know is simply a document, filed, versioned, reviewed and approved like the known ones. A pattern
// rather than a narrow, so a tool's input schema carries it.
export const DocumentKind = type(
  new RegExp(
    `^(?!(?:${[...BUNDLE_KINDS, MATERIAL_KIND].join("|")})$)[a-z][a-z0-9_]{0,63}$`,
  ),
).describe("a document kind: a short lowercase slug such as build_plan");
export const isDocumentKind = (kind: string) => DocumentKind.allows(kind);
const WritableArtifactKind = DocumentKind.or(type.enumerated(...BUNDLE_KINDS));
const content = type("string > 0").atMostLength(256 * 1024);
export const DocumentContent = content;
export const MAX_APPROVAL_PACKAGE_BYTES = 4 * 1024 * 1024;

// The server checks design and approval-package limits in bytes; apps have no size limit.
// Text documents are held to DocumentContent.
export const ArtifactKindWrite = type({
  "+": "reject",
  kind: WritableArtifactKind,
  title: text,
  content: "string > 0",
  "openQuestions?": OpenQuestions,
  "approaches?": ApproachesMeta,
});
export type ArtifactKindWrite = typeof ArtifactKindWrite.infer;
const documentFields = {
  title: text,
  content,
  "openQuestions?": OpenQuestions,
};
// The fields a writer saves, by the kind it was deployed for; the server files it under that kind, and a
// kind the writer repeats from its task must match. A flat object, since some providers read only a
// tool schema's top-level properties and send nothing for a union.
export const WriterDocumentFields = {
  product_requirements: type({
    "+": "reject",
    "kind?": "'product_requirements'",
    ...documentFields,
  }),
  build_plan: type({
    "+": "reject",
    "kind?": "'build_plan'",
    ...documentFields,
  }),
};
// The fields a writer of any document saves, under the kind its task names.
export const AnyDocumentFields = type({
  "+": "reject",
  kind: DocumentKind,
  ...documentFields,
});
export const DocumentWrite = type({
  "+": "reject",
  kind: DocumentKind,
  title: text,
  content,
  "openQuestions?": OpenQuestions,
  "approaches?": ApproachesMeta,
});

export const ApprovalPackageSource = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  title: "string > 0",
  version: "number.integer > 0",
  sha256,
});
export type ApprovalPackageSource = typeof ApprovalPackageSource.infer;

export const ApprovalPackageManifest = type({
  "+": "reject",
  audience: "string > 0",
  decisionNeeded: "string > 0",
  tone: "string > 0",
  length: "string > 0",
  sources: ApprovalPackageSource.array().atLeastLength(1),
});
export type ApprovalPackageManifest = typeof ApprovalPackageManifest.infer;

// The record a run that files approval packages keeps: the assignment it was given, whose audience,
// decision and pinned sources every package it files must match; whatever else it holds stays.
export const PackageAssignmentRecord = type({
  "+": "ignore",
  assignment: {
    "+": "ignore",
    audience: "string > 0",
    decisionNeeded: "string > 0",
    "tone?": "string",
    "length?": "string",
    sources: ApprovalPackageSource.onUndeclaredKey("ignore")
      .array()
      .atLeastLength(1),
  },
});
export type PackageAssignmentRecord = typeof PackageAssignmentRecord.infer;

export const ApprovalPackageBundle = type({
  "+": "reject",
  manifest: ApprovalPackageManifest,
  deck: "Record<string, unknown>",
  pptxBase64: "string > 0",
  pdfBase64: "string > 0",
  "documents?": { "[string]": "string" },
});
export type ApprovalPackageBundle = typeof ApprovalPackageBundle.infer;

// A design document's content: the designer's .builder files keyed by path, DESIGN.md and
// designs/index.html among them.
export const DesignBundle = type({
  "+": "reject",
  files: type({ "[string]": "string" }).narrow(
    (files, ctx) =>
      ("DESIGN.md" in files && "designs/index.html" in files) ||
      ctx.mustBe("a bundle with DESIGN.md and designs/index.html"),
  ),
});
export type DesignBundle = typeof DesignBundle.infer;

// One look a designer explores for the person to compare: a short label and its art direction.
export const DesignConcept = type({
  "+": "reject",
  label: type("string > 0").atMostLength(80),
  direction: type("string > 0").atMostLength(600),
});
export type DesignConcept = typeof DesignConcept.infer;

// The coordinator records the concept a run it just deployed works on.
export const DesignConceptRecord = type({
  "+": "reject",
  runId: "string > 0",
  concept: DesignConcept,
});
export type DesignConceptRecord = typeof DesignConceptRecord.infer;

// The live coder's working copy of the build plan's acceptance checklist, ticked as items pass. The
// filed plan is approved by its hash, so the ticks live here and never version the plan.
export const AcceptanceChecklist = type({ "+": "reject", markdown: "string" });
export type AcceptanceChecklist = typeof AcceptanceChecklist.infer;

// The app's user manual, docs/USER-MANUAL.md, as the coder keeps it or as filed with the app, with
// each picture it shows keyed as the markdown names it ("manual/home.png") and carried as a data URL.
export const UserManual = type({
  "+": "reject",
  markdown: "string",
  pictures: { "[string]": "string" },
});
export type UserManual = typeof UserManual.infer;

// The project's app as the person can open it, served by the server at url, the app's own origin.
// The server runs it while the project is open from the project's current files: the build
// workspace's (source builder) while a coder builds, else the saved app: the latest commit of the
// app repository's main (source repository) or, for a project from before app repositories, its
// latest filed version (source filed). Starting names its phase; a failed app carries its error
// and the last lines of its log.
export const LiveApp = type({
  "+": "reject",
  state: "'not_built' | 'stopped' | 'starting' | 'running' | 'failed'",
  "source?": "'builder' | 'filed' | 'repository'",
  "version?": "number.integer > 0",
  "commit?": "string",
  "phase?": "'installing' | 'starting'",
  "url?": "string",
  "error?": "string",
  "log?": "string[]",
  // The demo account the app seeds, from the starter's demo account file in its current files.
  "demoLogin?": { "+": "reject", email: "string", password: "string" },
});
export type LiveApp = typeof LiveApp.infer;

// An app document's content: the coder's app source keyed by path, in the design bundle's shape.
// Files that are not UTF-8 text are kept base64-encoded under binary; bundles filed before binaries
// were kept have none.
export const AppBundle = type({
  "+": "reject",
  files: type({ "[string]": "string" }).narrow(
    (files, ctx) =>
      Object.keys(files).length > 0 || ctx.mustBe("a bundle with a file"),
  ),
  "binary?": { "[string]": "string" },
});
export type AppBundle = typeof AppBundle.infer;

// What filed an app version: a passing check-app in the coder's run, a person's snapshot of the
// latest coder workspace, or a person's import. Versions filed before sources were recorded have none.
const AppVersionSource = type("'check' | 'snapshot' | 'import'");
export const AppVersionMetadata = type({
  source: AppVersionSource,
  "runId?": "string > 0",
  bytes: "number.integer >= 0",
});
export type AppVersionMetadata = typeof AppVersionMetadata.infer;

export const AppVersion = type({
  "+": "reject",
  version: "number.integer > 0",
  createdAt: "string",
  "source?": AppVersionSource,
  "runId?": "string > 0",
  "bytes?": "number.integer >= 0",
});
export type AppVersion = typeof AppVersion.infer;
// Whether this viewer can snapshot the project's newest coder workspace now, or why not: they may
// only read the project, no coder has run, or its workspace cannot be read by this server.
export const AppSnapshotState = type({
  "+": "reject",
  ready: "true",
  runId: "string > 0",
}).or({
  "+": "reject",
  ready: "false",
  code: "'forbidden' | 'coder_run_not_found' | 'app_workspace_unavailable'",
  "runId?": "string > 0",
  "reason?": "'workspace_missing' | 'workspace_empty'",
});
export type AppSnapshotState = typeof AppSnapshotState.infer;
// Versions newest first.
export const AppVersionList = type({
  "+": "reject",
  versions: AppVersion.array(),
  snapshot: AppSnapshotState,
});
export type AppVersionList = typeof AppVersionList.infer;

export const ArtifactRef = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  version: "number.integer > 0",
  sha256,
});
export type ArtifactRef = typeof ArtifactRef.infer;

// designChosen: the filed design option is the project's design, chosen by Builder because the
// person handed approvals over.
export const ArtifactReceipt = type({
  "+": "reject",
  artifact: ArtifactRef,
  "designChosen?": "true",
});

export const ServerArtifactReceipt =
  ArtifactReceipt.onDeepUndeclaredKey("ignore");

// A snapshot names the version that now holds the workspace; filed is false when the latest
// version already held exactly these files.
export const AppSnapshotReceipt = type({
  "+": "reject",
  artifact: ArtifactRef,
  filed: "boolean",
  runId: "string > 0",
});
export type AppSnapshotReceipt = typeof AppSnapshotReceipt.infer;

// The project values asked for by name, each as stored, any JSON, or null when the project has
// none yet.
export const ProjectValues = type({
  "+": "reject",
  values: { "[string]": "unknown" },
});
export type ProjectValues = typeof ProjectValues.infer;

// Project values to save by name; the server checks each against the type its declaration names.
export const ProjectValuesWrite = type({
  "+": "reject",
  values: type({ "[string]": "unknown" }).narrow(
    (values, ctx) =>
      Object.keys(values).length > 0 || ctx.mustBe("at least one value"),
  ),
});
export type ProjectValuesWrite = typeof ProjectValuesWrite.infer;

// The person's choice of a filed design option at the version they saw; the server files it as the
// design and records the person's approval of exactly that design version.
export const DesignChoice = type({
  "+": "reject",
  artifactId: "string > 0",
  version: "number.integer > 0",
});
export type DesignChoice = typeof DesignChoice.infer;

export const DesignChoiceReceipt = type({
  "+": "reject",
  design: ArtifactRef,
  concept: "string > 0",
});
export type DesignChoiceReceipt = typeof DesignChoiceReceipt.infer;

// The person approves a filed document at the version they read, with no question asking for it.
export const DocumentApproval = type({
  "+": "reject",
  version: "number.integer > 0",
});
export type DocumentApproval = typeof DocumentApproval.infer;

// The approval recorded, and the open question it answered when it covered all that one asked for.
export const DocumentApprovalReceipt = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  version: "number.integer > 0",
  "answered?": "string > 0",
});
export type DocumentApprovalReceipt = typeof DocumentApprovalReceipt.infer;

// Newest version filed by a plan-step run, tying approval checks back to that step.
const ArtifactWrittenFor = type({
  "+": "reject",
  step: "string > 0",
  version: "number.integer > 0",
  at: "string > 0",
});

// Where a version filed as a folder is served on the server's Files origin: url opens its page in a
// sandboxed frame, download is a zip of the folder.
export const FilesAddress = type({
  "+": "reject",
  url: "string > 0",
  download: "string > 0",
});
export type FilesAddress = typeof FilesAddress.infer;

export const ArtifactListItem = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  title: "string > 0",
  version: "number.integer > 0",
  sha256,
  filedAt: "string > 0",
  // The version filed as a folder; a Markdown document has none and is read as content.
  "files?": FilesAddress,
  "approvedVersion?": "number.integer > 0",
  // When the person recorded that approval, where the record says.
  "approvedAt?": "string > 0",
  // How many open questions the current version leaves for the person; none when absent.
  "openQuestionCount?": "number.integer > 0",
  "writtenFor?": ArtifactWrittenFor,
});
export type ArtifactListItem = typeof ArtifactListItem.infer;
export const ArtifactList = type({
  "+": "reject",
  artifacts: ArtifactListItem.array(),
  inFlight: InFlightRun.array(),
  failed: FailedRun.array(),
  // The kinds of filed documents waiting for the person's approval.
  awaitingApproval: type("string > 0").array(),
  // Whether the app's first build is done: a version filed after a coder's passing check.
  appBuilt: "boolean",
});
export type ArtifactList = typeof ArtifactList.infer;

export const ArtifactRead = type({
  "+": "reject",
  "artifactId?": "string > 0",
  "kind?": "string > 0",
  "version?": "number.integer > 0",
});
export type ArtifactRead = typeof ArtifactRead.infer;

export const ArtifactContent = type({
  "+": "reject",
  artifactId: "string > 0",
  kind: "string > 0",
  title: "string > 0",
  version: "number.integer > 0",
  sha256,
  filedAt: "string > 0",
  content: "string",
  "files?": FilesAddress,
  "openQuestions?": OpenQuestions,
  "approaches?": ApproachesMeta,
});
export type ArtifactContent = typeof ArtifactContent.infer;

export const ArtifactApprovalRecord = type({
  "+": "reject",
  tool: "'request_approval' | 'instruct_coder'",
  artifacts: ArtifactRef.array().atLeastLength(1),
});
export type ArtifactApprovalRecord = typeof ArtifactApprovalRecord.infer;

export const ArtifactApprovalReceipt = type({
  "+": "reject",
  approvalId: "string > 0",
  artifacts: ArtifactRef.array(),
});
export type ArtifactApprovalReceipt = typeof ArtifactApprovalReceipt.infer;

// A native approval no longer pending, as its record settled it, with the exact document versions
// the server recorded it approving. The tool's arguments are the ask the person saw on its card.
export const DecidedApproval = type({
  "+": "reject",
  approvalId: "string > 0",
  toolName: "string > 0",
  toolArguments: "Record<string, unknown>",
  status: "'approved' | 'rejected' | 'timeout' | 'expired'",
  scope: "'once' | 'always' | null",
  createdAt: "string > 0",
  resolvedAt: "string > 0 | null",
  documents: type({
    "+": "reject",
    kind: "string > 0",
    version: "number.integer > 0",
  }).array(),
});
export type DecidedApproval = typeof DecidedApproval.infer;

export const DecidedApprovalList = type({
  "+": "reject",
  approvals: DecidedApproval.array(),
});
export type DecidedApprovalList = typeof DecidedApprovalList.infer;

export const MaterialReceipt = type({
  "+": "reject",
  materials: ArtifactRef.array(),
});
export type MaterialReceipt = typeof MaterialReceipt.infer;

// A material the person took back: archived, so it leaves every list while its versions stay.
export const MaterialRemovedReceipt = type({
  "+": "reject",
  artifactId: "string > 0",
  title: "string",
  // Whether a running coordinator was told the file is withdrawn.
  told: "boolean",
});
export type MaterialRemovedReceipt = typeof MaterialRemovedReceipt.infer;

// The attachment types the project's coordinator model reads, and the server's attachment limits.
// Empty when the model's catalog offering declares neither vision-input nor document-input.
export const AcceptedMaterials = type({
  "+": "reject",
  mimeTypes: "string[]",
  maxFiles: "number.integer > 0",
  maxFileBytes: "number.integer > 0",
  maxTotalBytes: "number.integer > 0",
});
export type AcceptedMaterials = typeof AcceptedMaterials.infer;

// A document stays approved across small unplanned rewrites, and re-gates when a plan step rewrites it.
export function isApproved(item: {
  approvedVersion?: number;
  writtenFor?: { version: number };
}): boolean {
  if (item.approvedVersion === undefined) return false;
  if (item.writtenFor !== undefined)
    return item.approvedVersion >= item.writtenFor.version;
  return true;
}
