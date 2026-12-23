import { type } from "arktype";
import { AppFolderAdmissionRefusal } from "./app-files.ts";
import { APP_KIND, ArtifactKindWrite, DocumentContent } from "./artifact.ts";
import { ProfileId } from "./models.ts";

export const ProjectId = type(/^[A-Za-z0-9][A-Za-z0-9_-]{0,127}$/);
export const text = type("string > 0").atMostLength(2000);
/** What a project is called until it has a name. */
export const UNNAMED_PROJECT = "New Project";
/** How much of the opening idea a project is named from. */
export const NAMED_FROM_LENGTH = 4000;
// How the coder of a folder project runs its commands: in the sandbox, or as the person.
export const AppFolderIsolation = type("'sandbox' | 'none'");
export type AppFolderIsolation = typeof AppFolderIsolation.infer;
// The folder on the server's machine that a new project works in, a new one in the projects folder
// without a path, and the mode its coder starts in, the person's default without one.
export const AppFolderChoice = type({
  "+": "reject",
  "path?": "string > 0",
  "isolation?": AppFolderIsolation,
});
export type AppFolderChoice = typeof AppFolderChoice.infer;
// Asks what a new project would find in a folder, before one is made: the folder at `path`, or
// without it the projects folder, which a new folder would be made in.
export const AppFolderInspect = type({ "+": "reject", "path?": "string > 0" });
export type AppFolderInspect = typeof AppFolderInspect.infer;
// The project that already works in a folder, in one inside it, or in one that contains it.
export const AppFolderHolder = type({
  "+": "reject",
  projectId: ProjectId,
  title: text,
  archived: "boolean",
  relation: "'same' | 'inside' | 'contains'",
});
export type AppFolderHolder = typeof AppFolderHolder.infer;
// The folder, with the home folder written as ~ when it is the projects folder; why it is refused,
// when it is, with the folder found in it that is not Builder's or the project that holds it, when that
// is why; whether it holds a .git, a project file of Builder's, and files of the person's; and the mode
// a project made now would run in unless the person chooses another.
export const AppFolderInspection = type({
  "+": "reject",
  path: "string > 0",
  "refused?": AppFolderAdmissionRefusal,
  "found?": "string > 0",
  "holder?": AppFolderHolder,
  git: "boolean",
  project: "boolean",
  files: "boolean",
  isolation: AppFolderIsolation,
});
export type AppFolderInspection = typeof AppFolderInspection.infer;
export const ProjectMutation = type.or(
  {
    "+": "reject",
    mutationId: ProjectId,
    idempotencyKey: ProjectId,
    command: "'create_project'",
    // The model profile the project runs on; the creator's active one when absent. The opening
    // idea is not stored: it becomes the coordinator's first message when present. Without a title the
    // server names the project from it, or from nameFrom when the idea is sent later with files.
    payload: {
      "+": "reject",
      "title?": text,
      "nameFrom?": "string > 0",
      "profile?": ProfileId,
      "problemStatement?": "string > 0",
      "appFolder?": AppFolderChoice,
    },
  },
  {
    "+": "reject",
    mutationId: ProjectId,
    idempotencyKey: ProjectId,
    command: "'rename_project'",
    payload: { "+": "reject", title: text },
  },
  {
    "+": "reject",
    mutationId: ProjectId,
    idempotencyKey: ProjectId,
    command: "'set_isolation'",
    payload: { "+": "reject", isolation: AppFolderIsolation },
  },
  {
    "+": "reject",
    mutationId: ProjectId,
    idempotencyKey: ProjectId,
    command: "'version_project'",
    payload: { "+": "reject", sourceProjectId: ProjectId, title: text },
  },
);
export type ProjectMutation = typeof ProjectMutation.infer;
export const ProjectLifecycleStatus = type("'active' | 'archived'");
export type ProjectLifecycleStatus = typeof ProjectLifecycleStatus.infer;
// Something that must be dealt with before the project is deleted, as a plugin's check states it. key
// names exactly what was stated, so the person's word to delete anyway covers only what they read.
// preRemovalAction is the director action that clears it, absent when Builder cannot; its title names
// that step in the plan, where the statement is too long.
export const ProjectRemovalBlocker = type({
  "+": "reject",
  plugin: "string > 0",
  key: "string > 0",
  statement: "string > 0",
  "preRemovalAction?": {
    "+": "reject",
    plugin: "string > 0",
    action: "string > 0",
    title: "string > 0",
  },
});
export type ProjectRemovalBlocker = typeof ProjectRemovalBlocker.infer;
// Starts the removal the person approved: the keys of the blockers they were shown.
export const ProjectRemovalStart = type({
  "+": "reject",
  approved: "string[]",
});
export type ProjectRemovalStart = typeof ProjectRemovalStart.infer;
// Deletes the project, leaving what the blockers with these keys name as it is. removal is the start
// of the removal the person saw as ready, for a delete that asks nothing more.
export const ProjectDeletion = type({
  "+": "reject",
  ignoredBlockers: "string[]",
  "removal?": "string > 0",
});
export type ProjectDeletion = typeof ProjectDeletion.infer;
// Why a removal was not started or a project not deleted: what blocks it is not what the person was
// shown. These are the blockers that stand now.
export const ProjectRemovalChanged = type({
  code: "'removal_changed'",
  blockers: ProjectRemovalBlocker.array(),
});
// Where a started removal stands: an action is still to run or running, something still blocks it
// with nothing left to run, or nothing does.
export const StartedRemovalStatus = type("'removing' | 'blocked' | 'ready'");
export type StartedRemovalStatus = typeof StartedRemovalStatus.infer;
// An approved step and where it stands. One that needs the person waits for them to sign in.
export const ApprovedRemovalStep = type({
  "+": "reject",
  key: "string > 0",
  title: "string > 0",
  statement: "string > 0",
  state: "'to_do' | 'running' | 'needs_you' | 'done' | 'failed'",
  "startedAt?": "string > 0",
});
export type ApprovedRemovalStep = typeof ApprovedRemovalStep.infer;
export const ProjectRemoval = type({
  "+": "reject",
  status: StartedRemovalStatus.or("'none'"),
  // When the removal was started, which a delete that asks nothing more sends back.
  "startedAt?": "string > 0",
  // What blocks the removal now. Empty for a person who cannot change the project.
  blockers: ProjectRemovalBlocker.array(),
  // The approved steps that Builder does. Empty for a person who cannot change the project.
  approved: ApprovedRemovalStep.array(),
});
export type ProjectRemoval = typeof ProjectRemoval.infer;
export const ProjectView = type({
  "+": "reject",
  projectId: ProjectId,
  tenantId: "string > 0",
  title: text,
  status: ProjectLifecycleStatus,
  "versionOf?": { "+": "reject", projectId: ProjectId, title: text },
  removal: ProjectRemoval,
  // The folder a folder project works in: where it is, the same with the home folder written as ~,
  // how its coder runs and whether the server finds it now.
  "appFolder?": {
    "+": "reject",
    path: "string > 0",
    shortPath: "string > 0",
    isolation: AppFolderIsolation,
    available: "boolean",
  },
});
export type ProjectView = typeof ProjectView.infer;
export const ProjectMutationReceipt = type({
  "+": "reject",
  ok: "true",
  mutationId: ProjectId,
  projectId: ProjectId,
});

// Shipped is the person's mark; building means a coder run exists; anything else is an idea.
export const ProjectStage = type("'idea' | 'building' | 'shipped'");
export type ProjectStage = typeof ProjectStage.infer;

// Listing exposes lifecycle truth without plan bodies: a home page reads many
// projects, and each full plan read stays separately authorized and filtered.
export const ProjectSummary = type({
  "+": "reject",
  projectId: ProjectId,
  tenantId: "string > 0",
  title: text,
  status: ProjectLifecycleStatus,
  stage: ProjectStage,
  shippedAt: "string | null",
  createdAt: "string > 0",
  updatedAt: "string > 0",
  lastActivityAt: "string > 0",
  // Only while a removal is started.
  "removal?": {
    "+": "reject",
    status: StartedRemovalStatus,
    startedAt: "string > 0",
  },
});
export type ProjectSummary = typeof ProjectSummary.infer;
export const ProjectSummaryList = type({
  "+": "reject",
  projects: ProjectSummary.array(),
});
export type ProjectSummaryList = typeof ProjectSummaryList.infer;
export const ProjectLifecycleReceipt = type({
  "+": "reject",
  ok: "true",
  projectId: ProjectId,
  status: ProjectLifecycleStatus,
});
export type ProjectLifecycleReceipt = typeof ProjectLifecycleReceipt.infer;
export const ProjectShipReceipt = type({
  "+": "reject",
  ok: "true",
  projectId: ProjectId,
  shippedAt: "string | null",
});
export type ProjectShipReceipt = typeof ProjectShipReceipt.infer;

// The icons a surface's status may lead with, named for what they mean, so a plugin can pick one
// without drawing it; the room draws each.
export const SurfaceStatusIcon = type(
  "'upload' | 'sync' | 'check' | 'alert' | 'off'",
);
export type SurfaceStatusIcon = typeof SurfaceStatusIcon.infer;
// Where a surface shown on its own stands, in a word or two, which the room shows wherever it lists
// the surface and opens it from. label names its subject as well as where it stands, as "Publish
// failed" does, because it stands in for the surface's name there. icon leads the label. tone is how
// much it asks of the person, from neutral to failed, and draws the dot after the label; neutral when
// absent.
export const SurfaceStatus = type({
  "+": "reject",
  label: "string > 0",
  "icon?": SurfaceStatusIcon,
  "tone?": "'neutral' | 'success' | 'warning' | 'needs_you' | 'failed'",
});
export type SurfaceStatus = typeof SurfaceStatus.infer;
export const ShownScreen = type({
  "+": "reject",
  plugin: "string > 0",
  action: "string > 0",
  state: "unknown",
  // How many milliseconds after this read the clock alone changes the state, so the reader reads
  // it again then.
  "changesIn?": "number > 0",
  // Where it stands, when its surface declares a status and has one now.
  "status?": SurfaceStatus,
});
export type ShownScreen = typeof ShownScreen.infer;
// What the person reads before agreeing to an action that removes what a plan made: its name in a few
// words, as a thing still to do, what goes, and whether what people entered in it is destroyed with
// it or kept.
export const Removes = type({
  "+": "reject",
  title: "string > 0",
  what: "string > 0",
  entered: "string > 0",
});
export type Removes = typeof Removes.infer;
// An installed ready-made plan as a screen reads it, in its manifest's words.
export const ReadyPlanOffer = type({
  "+": "reject",
  handle: "string > 0",
  // What it does, as its package describes it.
  about: "string > 0",
  groups: "string[]",
  // The handles of the plugins its steps name, each once.
  plugins: "string[]",
  // The fact that ends it, when it names one.
  "ends?": "string > 0",
  // What the person reads before it first does its work for the project, when it says.
  "firstRun?": "string > 0",
  // The action that takes down what it published, when it declares one, with what that action's
  // definition tells the person it removes.
  "takeDown?": {
    "+": "reject",
    plugin: "string > 0",
    action: "string > 0",
    removes: Removes,
  },
});
export type ReadyPlanOffer = typeof ReadyPlanOffer.infer;
// What the server prepared for the screen a question opened, as its view draws it.
export const AskedScreen = type({
  "+": "reject",
  questionId: "string > 0",
  data: "unknown",
});
export type AskedScreen = typeof AskedScreen.infer;

/** Whether a path names something inside the folder it is read from. */
export const isContainedPath = (path: string) =>
  path !== "" &&
  !path.startsWith("/") &&
  !path.includes("\\") &&
  !path.includes("\0") &&
  !path.split("/").includes("..");

// A portable project: every filed document at its current version. approved
// says a person approved exactly that version; importing the file is the
// importing person's own approval of each document marked approved.
// files holds a document saved as a folder, such as a slide deck: UTF-8 text by path, anything else
// base64-encoded under binary. Its content may then be empty. filedAs is the id and version it had in
// the project it comes from, by which another document's files may name it.
const ProjectExportFiles = type({
  "+": "reject",
  files: { "[string]": "string" },
  "binary?": { "[string]": "string" },
}).narrow(({ files, binary }, ctx) => {
  const paths = [...Object.keys(files), ...Object.keys(binary ?? {})];
  return (
    (paths.length > 0 && paths.every(isContainedPath)) ||
    ctx.mustBe("files, each by a path inside the document's folder")
  );
});
const ProjectExportDocument = ArtifactKindWrite.merge({
  "+": "reject",
  content: "string",
  approved: "boolean",
  "files?": ProjectExportFiles,
  "filedAs?": {
    "+": "reject",
    artifactId: "string > 0",
    version: "number.integer > 0",
  },
}).narrow(
  ({ content, files }, ctx) =>
    content !== "" ||
    files !== undefined ||
    ctx.mustBe("a document with content or files"),
);
// A file is filed as a base64 data: URL, as an uploaded one is, up to the bytes an upload takes per
// file (PER_ATTACHMENT_LIMIT_BYTES); a text material keeps a document's limit.
const MATERIAL_FILE_MAX_BYTES = 10 * 1024 * 1024;
const fileBytes = (content: string) => {
  const base64 = content.slice(content.indexOf(",") + 1);
  const padding = base64.endsWith("==") ? 2 : base64.endsWith("=") ? 1 : 0;
  return (base64.length * 3) / 4 - padding;
};
const MaterialFile = type(/^data:[^,]*;base64,/).narrow(
  (content, ctx) =>
    fileBytes(content) <= MATERIAL_FILE_MAX_BYTES ||
    ctx.mustBe(`a file of at most ${MATERIAL_FILE_MAX_BYTES} bytes`),
);
export const MaterialContent = DocumentContent.or(MaterialFile);
// A document with no kind of its own, filed as a material under its title.
export const ProjectExportMaterial = ArtifactKindWrite.pick("title").merge({
  content: MaterialContent,
});
export type ProjectExportMaterial = typeof ProjectExportMaterial.infer;
export const ProjectExport = type({
  "+": "reject",
  format: "'corbits-builder.project'",
  version: "1",
  title: text,
  documents: ProjectExportDocument.array(),
  "materials?": ProjectExportMaterial.array(),
});
export type ProjectExport = typeof ProjectExport.infer;
// Imports the project file a folder holds, in place of an exported one: the new project works in that
// folder, and the person's words follow the server's own line in its first message.
export const ProjectFolderImport = type({
  "+": "reject",
  appFolder: {
    "+": "reject",
    path: "string > 0",
    "isolation?": AppFolderIsolation,
  },
  problemStatement: "string > 0",
});
export type ProjectFolderImport = typeof ProjectFolderImport.infer;
// Files embedded in a project file can take it far past the default limit of a JSON body.
export const MAX_PROJECT_FILE_BYTES = 128 * 1024 * 1024;
// A project zip's parts: the planning documents and materials, the design with its options and
// mockups, and the built app.
export const ExportSection = type("'planning' | 'design' | 'build'");
export type ExportSection = typeof ExportSection.infer;
export const EXPORT_SECTIONS: readonly ExportSection[] = [
  "planning",
  "design",
  "build",
];
export function exportSection(kind: string): ExportSection {
  if (kind === APP_KIND) return "build";
  if (kind === "design" || kind === "design_option") return "design";
  return "planning";
}
export const ProjectImportReceipt = type({
  "+": "reject",
  projectId: ProjectId,
  "omitted?": "string[]",
});
export type ProjectImportReceipt = typeof ProjectImportReceipt.infer;
