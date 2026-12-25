import { constants as fsConstants } from "node:fs";
import {
  mkdir,
  mkdtemp,
  open,
  realpath,
  rm,
  rmdir,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, dirname, extname, join, relative, resolve } from "node:path";
import { actionSteps } from "@corbits-builder/plan";
import type { Fact } from "@corbits-builder/plugin";
import {
  PUBLISH_GO_AHEAD,
  PUBLISH_RELEASE,
  PublishRelease,
} from "@corbits-builder/publish-contract";
import {
  isBundleKind,
  isDocumentKind,
  isDesignFolder,
} from "@corbits-builder/schemas/artifact";
import { holdsApp } from "@corbits-builder/schemas/app-files";
import { AppRun } from "@corbits-builder/schemas/installed-workflows";
import { type } from "arktype";
import { isDirectorAction, type Catalog } from "../plugins/catalog.ts";
import { forCount, missingText } from "../plugins/discover.ts";
import { documentApprovalSteering } from "../plugins/execute.ts";
import {
  isReady,
  makersIn,
  readiness,
  recoveryActions,
  skippedPlanFacts,
  standingOf,
} from "../plugins/facts.ts";
import {
  appFiles,
  readApp,
  VALUES_FILE,
} from "@corbits-builder/isolation/preview-runner";
import type { ToolResult } from "@corbits-builder/isolation/tools";
import { readyDesign } from "./design-form-factors.ts";
import { appFolderReading } from "./app-folder.ts";
import { fileFolder } from "./files.ts";
import {
  DESIGN_INPUTS,
  markWorkingFolders,
  WorkingFolderRefused,
  writeInputs,
} from "./inputs.ts";
import {
  FILE_KIND,
  type Artifact,
  type FiledArtifact,
  type RunRecord,
} from "./project.ts";
import {
  isErrnoCode,
  isLexicallyInside,
  safeRemoveInside,
} from "@corbits-builder/isolation/safe-files";
import {
  AGENTS_FOLDER,
  PlainRecord,
  refused,
  type SessionContext,
} from "./shared.ts";
import { validateApprovalPackageManifest } from "./transfer.ts";

// builder files save: what the coordinator saves from its workspace for the person, as files of the
// kinds Builder knows, with the project values it hands over.

type Saved = {
  artifactId: string;
  kind: string;
  title: string;
  version: number;
  // What a design saved for form factors holds of each.
  holds?: string;
};

const RUN_VALUE = "stack.run";

/**
 * Opens and reads a regular file without following a final symlink, closing the
 * TOCTOU swap window between realpath validation and reading file contents.
 */
async function readFileNoFollow(filePath: string): Promise<Buffer> {
  const handle = await open(
    filePath,
    fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW,
  );
  try {
    const info = await handle.stat();
    if (!info.isFile()) {
      throw new Error("Path is not a regular file.");
    }
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}
const INPUT_HEADER = /^Filed [a-z0-9_]+, version \d+\.\n\n/;

const SaveCall = type({
  operation: "'save'",
  path: "string > 0",
  "id?": "string > 0",
  "kind?": "string > 0",
  "title?": "string > 0",
  "values?": "string > 0",
});

// Any document slug is a kind; a new one is simply a new document. The folder kinds are saved from
// their folders.
export function kindRefusal(kind: string) {
  if (isDocumentKind(kind) || isBundleKind(kind)) return undefined;
  return `${kind} is not a kind: use a short lowercase slug such as product_requirements, or leave --kind out.`;
}

/** The agent whose folder holds this path, read through the coordinator's agents/<id>. */
function agentAt(session: SessionContext, path: string) {
  const inside = relative(
    join(session.coordinatorWorkspace, AGENTS_FOLDER),
    path,
  );
  if (inside === "" || inside.startsWith("..")) return undefined;
  const [runId] = inside.split("/");
  return session.project.data.runs.find((run) => run.runId === runId);
}

/**
 * Resolves `hostPath` through symlinks and ensures it stays inside the coordinator's workspace
 * or one of its explicitly linked folders (app/ or an agent workspace). Returns undefined if a
 * symlink escapes outside that boundary or the target does not exist.
 */
async function insideReach(
  session: SessionContext,
  hostPath: string,
): Promise<string | undefined> {
  let real: string;
  try {
    real = await realpath(hostPath);
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT")) return undefined;
    throw cause;
  }
  const roots = [
    session.coordinatorWorkspace,
    session.appFolder,
    ...session.project.data.runs.map((run) => session.workspaceOf(run)),
  ];
  for (const candidate of new Set(roots)) {
    let root: string;
    try {
      root = await realpath(candidate);
    } catch (cause) {
      if (isErrnoCode(cause, "ENOENT")) continue;
      throw cause;
    }
    if (real === root || real.startsWith(`${root}/`)) return real;
  }
  return undefined;
}

function resolveWantedKind(
  session: SessionContext,
  kind: string | undefined,
  previous: Artifact | undefined,
  run: RunRecord | undefined,
): string | undefined {
  if (kind !== undefined) return kind;
  if (previous) return previous.kind;
  if (
    run &&
    session.catalog.packages.get(run.workflow)?.agent.workspace?.kind ===
      "design"
  )
    return "design_option";
  return run?.kind;
}

async function resolveSaveTarget(
  session: SessionContext,
  raw: Record<string, unknown>,
  cwd: string,
) {
  const call = SaveCall(raw);
  if (call instanceof type.errors) return refused(call.summary);
  const { path, id, kind, title, values } = call;
  const target = session.coordinatorTarget.hostPath(path, cwd);
  if (
    resolve(target) !== resolve(session.coordinatorWorkspace) &&
    !isLexicallyInside(session.coordinatorWorkspace, target)
  ) {
    return refused("That path is outside your workspace.");
  }
  const found = await statOf(target);
  if (!found) return refused(`Your workspace has no ${path}.`);
  const realTarget = await insideReach(session, target);
  if (!realTarget) return refused("That path is outside your workspace.");
  const previous =
    id !== undefined
      ? session.project.data.artifacts.find(
          (artifact) => artifact.artifactId === id,
        )
      : undefined;
  if (id !== undefined && !previous)
    return refused(`No saved file ${id}. .inputs/files.md lists them.`);
  const run = agentAt(session, target);
  const wanted = resolveWantedKind(session, kind, previous, run);
  const wrong = wanted === undefined ? undefined : kindRefusal(wanted);
  if (wrong) return refused(wrong);
  if (previous && wanted !== undefined && wanted !== previous.kind)
    return refused(
      `${previous.artifactId} is ${previous.kind}, not ${wanted}.`,
    );
  return {
    target: realTarget,
    found,
    values,
    given: {
      previous,
      kind: wanted,
      title: title ?? previous?.title ?? run?.title,
      run,
    },
  };
}

/** What became of each value in a values file. */
interface SavedValues {
  saved: string[];
  left: string[];
  blocked: string[];
  runError: string | undefined;
}

function formatSaveReply(
  saved: Saved,
  valued: SavedValues | undefined,
): ToolResult {
  const said = [
    `Saved ${saved.kind} "${saved.title}" as ${saved.artifactId} v${String(saved.version)}.`,
  ];
  if (valued && valued.saved.length > 0)
    said.push(`Saved the values ${valued.saved.join(", ")}.`);
  if (valued && valued.blocked.length > 0)
    said.push(
      `Refused ${valued.blocked.join(", ")}: only a person's decision on screen may record them.`,
    );
  if (valued && valued.left.length > 0)
    said.push(
      `Left out ${valued.left.join(", ")}: no plugin declares them as values a model may save.`,
    );
  if (valued?.runError !== undefined)
    said.push(
      `Not saved: ${RUN_VALUE} is not a run command: ${valued.runError}`,
    );
  return {
    ...(valued?.runError === undefined ? {} : { isError: true }),
    content:
      saved.holds === undefined
        ? said.join(" ")
        : `${said.join(" ")}\n${saved.holds}`,
    data: {
      id: saved.artifactId,
      version: saved.version,
      kind: saved.kind,
      title: saved.title,
      ...(valued ? { values: valued } : {}),
    },
  };
}

function outcomeSaveRefusal(
  session: SessionContext,
  kind: string,
): string | undefined {
  const steps = session.planSteps();
  const open = actionSteps(steps).filter(
    (step) =>
      !step.finished &&
      step.plugin === "builder" &&
      step.action === "save" &&
      step.makes?.includes(kind) &&
      ((step.requires?.length ?? 0) > 0 || step.approval !== undefined),
  );
  if (open.length === 0) return undefined;
  const { facts, personFacts, approvalGates } = session.facts();
  const skippedFacts = skippedPlanFacts(session.catalog, steps);
  const required = [
    ...new Set(
      open.flatMap((step) =>
        (step.requires ?? []).filter((fact) => !skippedFacts.has(fact)),
      ),
    ),
  ];
  const ready = readiness(
    { builder: required.length > 0 ? { requires: [required] } : {} },
    { facts, personFacts, approvalGates, skippedFacts },
    open,
    standingOf(steps),
  );
  if (isReady(ready)) return undefined;
  const makers = makersIn(session.catalog);
  const factText = (fact: Fact) => session.catalog.factText(fact);
  const lines = [`${kind} was not saved.`];
  if (ready.own.length > 0) {
    const [only] = ready.own;
    const alternatives =
      ready.own.length === 1 && only ? only.map((fact) => [fact]) : ready.own;
    lines.push(
      forCount(ready.own.length, "It needs:", "It needs one of these:"),
      ...alternatives.map(
        (needed) =>
          `  - ${missingText(needed, needed.flatMap(makers), factText)}`,
      ),
    );
  }
  for (const { step, goAhead } of ready.steps.filter(
    ({ goAhead }) => goAhead.length > 0,
  )) {
    lines.push(
      `Plan step "${step}" waits for the person's go-ahead:`,
      ...goAhead.map(
        (fact) => `  - ${missingText([fact], makers(fact), factText)}`,
      ),
    );
  }
  const recovery = recoveryActions(makers, ready, facts);
  lines.push(
    recovery.length > 0
      ? `Next: ${recovery.join("; ")}; then save ${kind} again.`
      : `Next: finish the earlier step first; then save ${kind} again.`,
  );
  const steering = documentApprovalSteering(ready, facts);
  if (steering !== undefined) lines.push(steering);
  return lines.join("\n");
}

/** builder files save: a file or folder from the coordinator's workspace, saved for the person. */
export async function saveCommand(
  session: SessionContext,
  input: Record<string, unknown>,
  cwd: string,
): Promise<ToolResult> {
  const resolved = await resolveSaveTarget(session, input, cwd);
  if ("content" in resolved) return resolved;
  const { target, found, values, given } = resolved;
  if (given.kind !== undefined && isDocumentKind(given.kind)) {
    const blocked = outcomeSaveRefusal(session, given.kind);
    if (blocked !== undefined) return refused(blocked);
  }
  const saved = found.isDirectory()
    ? await saveFolder(session, target, given)
    : await saveFile(session, target, given);
  if (typeof saved === "string") return refused(saved);
  // Saving a paused agent's work takes it as it stands.
  if (given.run?.status === "paused")
    await session.project.record({
      type: "run.ended",
      runId: given.run.runId,
      status: "completed",
    });
  const valued =
    values !== undefined
      ? await saveValues(
          session,
          session.coordinatorTarget.hostPath(values, cwd),
        )
      : undefined;
  if (typeof valued === "string")
    return refused(
      `Saved ${saved.artifactId} v${String(saved.version)}, but not its values: ${valued}`,
    );
  await writeInputs(session, session.coordinatorWorkspace, DESIGN_INPUTS, true);
  return formatSaveReply(saved, valued);
}

export type AppFolderFiling =
  | { readonly outcome: "empty" }
  /** The coder's work in the folder is unfinished, so the latest app version stands. */
  | { readonly outcome: "held" }
  | {
      readonly outcome: "filed";
      readonly artifact: FiledArtifact;
      /** False when the folder matched the latest app version, which then stands. */
      readonly changed: boolean;
    };

type AppFolderGiven = {
  title?: string | undefined;
  writtenFor?: { step: string } | undefined;
  /** The coordinator's own save, which takes the folder as it stands whatever the coder's state. */
  force?: boolean;
};

/**
 * Whether a folder project's app is held at its latest version because the coder's work in the
 * folder is unfinished: a coder holds the folder now, or the coder that last worked there ended
 * without completing and the coordinator has not saved the folder by hand since.
 */
export function appFolderHeld(session: SessionContext): boolean {
  if (!session.worksInPlace) return false;
  if (session.activeAppWriter() !== undefined) return true;
  const latest = session.project.data.runs
    .filter((run) => session.inApp(run))
    .reduce<RunRecord | undefined>(
      (last, run) =>
        last === undefined || run.stretchAt > last.stretchAt ? run : last,
      undefined,
    );
  if (latest === undefined || latest.status === "completed") return false;
  const savedAt = session.project.data.appSavedAt;
  return (
    latest.endedAt === undefined ||
    savedAt === undefined ||
    savedAt < latest.endedAt
  );
}

/**
 * Files the app folder as it stands as the next app version. Every app version is filed here. In a
 * folder project it files only once the coder's work there is finished, unless `force` is set.
 */
export async function fileAppFolder(
  session: SessionContext,
  given: AppFolderGiven & { force: true },
): Promise<Exclude<AppFolderFiling, { outcome: "held" }>>;
export async function fileAppFolder(
  session: SessionContext,
  given?: AppFolderGiven,
): Promise<AppFolderFiling>;
export async function fileAppFolder(
  session: SessionContext,
  given: AppFolderGiven = {},
): Promise<AppFolderFiling> {
  const held = () => given.force !== true && appFolderHeld(session);
  if (held()) return { outcome: "held" };
  const reading = appFolderReading(session.options);
  if (session.worksInPlace)
    await markWorkingFolders(
      session.appFolder,
      given.force === true ? "fail" : "skip",
    );
  const files = await appFiles(session.appFolder, reading);
  if (!holdsApp(files.map(({ path }) => path))) return { outcome: "empty" };
  const app = session.project.artifact("app");
  const before = app?.versions.at(-1)?.version;
  const content = readApp(session.appFolder, files, reading);
  // A coder may have started while the folder was read; its half-written tree is never filed.
  if (held()) return { outcome: "held" };
  const artifact = await session.project.file(
    { kind: "app", title: given.title ?? app?.title ?? "App", content },
    given.writtenFor,
  );
  if (given.force === true && session.worksInPlace)
    await session.project.record({ type: "app.saved" });
  return { outcome: "filed", artifact, changed: artifact.version !== before };
}

function writtenFor(run: RunRecord | undefined) {
  return run?.step ? { step: run.step } : undefined;
}

/** One file: Markdown is a document; any other file is saved as a folder holding it. */
async function saveFile(
  session: SessionContext,
  target: string,
  given: {
    previous: Artifact | undefined;
    kind: string | undefined;
    title: string | undefined;
    run: RunRecord | undefined;
  },
): Promise<Saved | string> {
  const kind = given.kind ?? FILE_KIND;
  if (isBundleKind(kind))
    return `${kind} is saved from its folder, not one file.`;
  if (extname(target).toLowerCase() !== ".md") {
    const scratchRoot = join(session.project.root, ".tmp");
    await mkdir(scratchRoot, { recursive: true, mode: 0o700 });
    const holder = await mkdtemp(join(scratchRoot, "builder-save-"));
    try {
      await writeFile(
        join(holder, basename(target)),
        await readFileNoFollow(target),
      );
      return await saveAsFolder(session, holder, {
        ...given,
        kind,
        title: given.title ?? basename(target),
        content: "",
      });
    } finally {
      await rm(holder, { recursive: true, force: true });
    }
  }
  const content = (await readFileNoFollow(target))
    .toString("utf8")
    .replace(INPUT_HEADER, "");
  const title =
    given.title ??
    content.match(/^#\s+(.+)$/m)?.[1]?.trim() ??
    session.project.artifact(kind)?.title ??
    basename(target, ".md");
  const filed = await session.project.file(
    {
      kind,
      title,
      content,
      ...(given.previous ? { artifactId: given.previous.artifactId } : {}),
    },
    writtenFor(given.run),
  );
  return {
    artifactId: filed.artifactId,
    kind,
    title: filed.title,
    version: filed.version,
  };
}

/**
 * A folder, kept whole: the app folder is the app, whose files restore a later build; a design's
 * folder holds its DESIGN.md, which is the design's content.
 */
async function saveFolder(
  session: SessionContext,
  target: string,
  given: {
    previous: Artifact | undefined;
    kind: string | undefined;
    title: string | undefined;
    run: RunRecord | undefined;
  },
): Promise<Saved | string> {
  if ((await realpath(target)) === (await realpath(session.appFolder))) {
    let filing;
    try {
      filing = await fileAppFolder(session, {
        title: given.title,
        writtenFor: writtenFor(given.run),
        force: true,
      });
    } catch (cause) {
      if (cause instanceof WorkingFolderRefused) return cause.message;
      throw cause;
    }
    if (filing.outcome === "empty")
      return "Nothing to save: the app folder is empty.";
    session.preview.bumpRevision();
    const { artifactId, title, version } = filing.artifact;
    return { artifactId, kind: "app", title, version };
  }
  const kind = given.kind ?? FILE_KIND;
  if (kind === "design_option" || kind === "design") {
    const designPath = join(target, "DESIGN.md");
    const design = Bun.file(designPath);
    if (!(await design.exists()))
      return "Nothing to save: a design's folder holds its DESIGN.md, and this one has none.";
    if (!(await insideReach(session, designPath)))
      return "That design file is outside your workspace.";
    const content = await design.text();
    const title =
      given.title ??
      given.run?.concept ??
      content.match(/^#\s+(.+)$/m)?.[1]?.trim() ??
      "Design";
    return saveAsFolder(session, target, { ...given, kind, title, content });
  }
  if (kind === "approval_package") {
    const refusal = await approvalPackageRefusal(session, target);
    if (refusal !== undefined) return refusal;
  }
  if (kind !== FILE_KIND && isDocumentKind(kind)) {
    const example =
      kind === "user_manual"
        ? "app/docs/USER-MANUAL.md"
        : "a single Markdown (.md) file";
    return `${kind} is saved from a Markdown file, not a folder. Pass ${example} rather than a folder for kind ${kind}, or leave --kind out to save a folder.`;
  }
  return saveAsFolder(session, target, {
    ...given,
    kind,
    title: given.title ?? basename(target),
    content: "",
  });
}

async function approvalPackageRefusal(
  session: SessionContext,
  folder: string,
): Promise<string | undefined> {
  const manifestPath = join(folder, "manifest.json");
  const found = await statOf(manifestPath);
  if (!found)
    return "Nothing to save: an approval package folder must hold manifest.json, and this one has none.";
  if (!found.isFile())
    return "Nothing to save: manifest.json in an approval package folder must be a regular file.";
  const realPath = await insideReach(session, manifestPath);
  if (!realPath)
    return "That approval package manifest.json is outside your workspace.";
  let rawJson: string;
  try {
    rawJson = (await readFileNoFollow(realPath)).toString("utf8");
  } catch {
    return "Nothing to save: manifest.json could not be read.";
  }
  const validated = validateApprovalPackageManifest(
    rawJson,
    session.project.data,
  );
  if (typeof validated === "string") return `Nothing to save: ${validated}`;
  const indexStat = await statOf(join(folder, "index.html"));
  if (!indexStat || !indexStat.isFile())
    return "Nothing to save: an approval package folder must hold index.html, and this one has none.";
  return undefined;
}

/** Stores a folder as the next version of the files it saves again, or as new files. */
async function saveAsFolder(
  session: SessionContext,
  folder: string,
  given: {
    previous: Artifact | undefined;
    kind: string;
    title: string;
    content: string;
    run: RunRecord | undefined;
  },
): Promise<Saved | string> {
  const prior =
    given.previous ??
    (given.kind === FILE_KIND
      ? undefined
      : session.project.data.artifacts.find(
          (each) =>
            each.kind === given.kind &&
            (given.kind !== "design_option" || each.title === given.title),
        ));
  const last = prior?.versions.at(-1);
  const ready = isDesignFolder(given.kind)
    ? await readyDesign(session, folder, given.title, given.run, last)
    : undefined;
  if (typeof ready === "string") return ready;
  const files = await fileFolder(
    session.core,
    session.project.id,
    folder,
    last?.files?.id,
  );
  const filed = await session.project.file(
    {
      kind: given.kind,
      title: given.title,
      content: given.content,
      files: ready ? { ...files, formFactors: ready.holds } : files,
      ...(given.previous ? { artifactId: given.previous.artifactId } : {}),
    },
    writtenFor(given.run),
  );
  return {
    artifactId: filed.artifactId,
    kind: given.kind,
    title: filed.title,
    version: filed.version,
    ...(ready ? { holds: ready.says } : {}),
  };
}

/**
 * Whether an agent may not save this value: one that is private or that the person's answers write.
 * Clearing one, or the recorded release, is open only to the run that wrote the file when its
 * action declares the value, as a take-down does. No other agent can then hide a live app from the
 * check before a project is deleted.
 */
function isBlockedValue(
  catalog: Catalog,
  name: string,
  value: unknown,
  run: RunRecord | undefined,
): boolean {
  if (name === PUBLISH_RELEASE && value !== null)
    return PublishRelease(value) instanceof type.errors;
  if (
    name !== PUBLISH_RELEASE &&
    catalog.values.get(name)?.private !== true &&
    !catalog.protectedValues.has(name)
  )
    return false;
  const action = run && catalog.action(run.plugin, run.action);
  return !(
    value === null &&
    action !== undefined &&
    isDirectorAction(action) &&
    action.builder.writes.includes(name)
  );
}

/** Saves the values in a JSON file that some plugin declares and a model may save. */
async function saveValues(
  session: SessionContext,
  path: string,
): Promise<SavedValues | string> {
  if (!isLexicallyInside(session.coordinatorWorkspace, path))
    return "that values file is outside your workspace.";
  const found = await statOf(path);
  if (!found)
    return `there is no ${relative(session.coordinatorWorkspace, path)}.`;
  const realPath = await insideReach(session, path);
  if (!realPath) return "that values file is outside your workspace.";
  let parsed: unknown;
  try {
    parsed = JSON.parse((await readFileNoFollow(realPath)).toString("utf8"));
  } catch (cause) {
    return `${relative(session.coordinatorWorkspace, path)} is not JSON: ${cause instanceof Error ? cause.message : String(cause)}`;
  }
  const offered = PlainRecord(parsed);
  if (offered instanceof type.errors)
    return "the values file must hold one JSON object keyed by value name.";
  const run = agentAt(session, path);
  const values: Record<string, unknown> = {};
  const blocked: string[] = [];
  const left: string[] = [];
  let runError: string | undefined;
  for (const [name, raw] of Object.entries(offered)) {
    const declared = asDeclared(session.catalog, name, raw);
    const value =
      name === RUN_VALUE && declared !== null ? AppRun(declared) : declared;
    if (value instanceof type.errors) {
      runError = value.summary;
    } else if (isBlockedValue(session.catalog, name, value, run)) {
      blocked.push(name);
    } else if (!session.catalog.values.has(name)) {
      left.push(name);
    } else {
      values[name] = value;
    }
  }
  const saved = Object.keys(values);
  if (saved.length > 0) {
    // Recording a completed release consumes the one-shot publish go-ahead in host-owned state.
    const recorded =
      (values[PUBLISH_RELEASE] ?? null) !== null
        ? { ...values, [PUBLISH_GO_AHEAD]: null }
        : values;
    await session.project.record({ type: "values.saved", values: recorded });
  } else if (blocked.length > 0)
    return `${blocked.join(", ")} can only be recorded by a person's decision on screen.`;
  // One that names anything else is the app's own file.
  if (session.worksInPlace && left.length === 0 && runError === undefined)
    await dropValuesFile(session, realPath);
  return { saved, left, blocked, runError };
}

// The values file is the one piece of Builder's bookkeeping outside its marked working folders, so
// once read it leaves the person's folder, and out/ with it when nothing else is there.
async function dropValuesFile(session: SessionContext, read: string) {
  const folder = await realpath(session.appFolder);
  if (read !== join(folder, VALUES_FILE)) return;
  await safeRemoveInside(folder, VALUES_FILE);
  try {
    await rmdir(join(folder, dirname(VALUES_FILE)));
  } catch (cause) {
    if (!isErrnoCode(cause, "ENOTEMPTY") && !isErrnoCode(cause, "ENOENT"))
      throw cause;
  }
}

// A model writing JSON through the shell often sends a json value as its own JSON text.
function asDeclared(catalog: Catalog, name: string, value: unknown): unknown {
  if (typeof value !== "string" || catalog.values.get(name)?.type !== "json")
    return value;
  try {
    const parsed: unknown = JSON.parse(value);
    return typeof parsed === "object" && parsed !== null ? parsed : value;
  } catch {
    return value;
  }
}

async function statOf(path: string) {
  try {
    return await stat(path);
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT")) return undefined;
    throw cause;
  }
}
