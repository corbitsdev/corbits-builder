import { constants as fsConstants } from "node:fs";
import {
  mkdir,
  mkdtemp,
  open,
  realpath,
  rm,
  stat,
  writeFile,
} from "node:fs/promises";
import { basename, extname, join, relative, resolve } from "node:path";
import { actionSteps } from "@corbits-builder/plan";
import type { Fact } from "@corbits-builder/plugin";
import {
  PUBLISH_RELEASE,
  PublishRelease,
} from "@corbits-builder/publish-contract";
import { INPUTS_DIRECTORY } from "@corbits-builder/schemas/app-files";
import {
  isBundleKind,
  isDocumentKind,
} from "@corbits-builder/schemas/artifact";
import {
  formFactorKey,
  formFactorText,
} from "@corbits-builder/schemas/form-factor";
import {
  runTargets,
  savedRun,
} from "@corbits-builder/schemas/installed-workflows";
import { type } from "arktype";
import type { Catalog } from "../plugins/catalog.ts";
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
import { appBundle, appFiles } from "@corbits-builder/isolation/preview-runner";
import type { ToolResult } from "@corbits-builder/isolation/tools";
import { FORM_FACTOR_FILE, FormFactorFile, fileFolder } from "./files.ts";
import { DESIGN_INPUTS, writeInputs } from "./inputs.ts";
import { formFactorsOf, isDesign, sameWork } from "./project-types.ts";
import { FILE_KIND, type Artifact, type RunRecord } from "./project.ts";
import {
  AGENTS_FOLDER,
  isErrorCode,
  isLexicallyInside,
  PlainRecord,
  refused,
  safeWriteInside,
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
  "path?": "string > 0",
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
    if (isErrorCode(cause, "ENOENT")) return undefined;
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
      if (isErrorCode(cause, "ENOENT")) continue;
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
  { path, id, kind, title, values }: typeof SaveCall.infer & { path: string },
  cwd: string,
) {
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

type Valued = { saved: string[]; left: string[]; blocked: string[] };

function valuedText({ saved, left, blocked }: Valued): string[] {
  const said: string[] = [];
  if (saved.length > 0) said.push(`Saved the values ${saved.join(", ")}.`);
  if (blocked.length > 0)
    said.push(
      `Refused ${blocked.join(", ")}: only a person's decision on screen may record them.`,
    );
  if (left.length > 0)
    said.push(
      `Left out ${left.join(", ")}: no plugin declares them as values a model may save.`,
    );
  return said;
}

function formatSaveReply(saved: Saved, valued: Valued | undefined): ToolResult {
  const said = [
    `Saved ${saved.kind} "${saved.title}" as ${saved.artifactId} v${String(saved.version)}.`,
    ...(valued ? valuedText(valued) : []),
  ];
  return {
    content: said.join(" "),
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

/** builder files save --values with no path: the project values alone, with no file for the person. */
async function saveValuesAlone(
  session: SessionContext,
  { id, kind, title, values }: typeof SaveCall.infer,
  cwd: string,
): Promise<ToolResult> {
  if (values === undefined)
    return refused("path must be a string (was missing)");
  if (id !== undefined || kind !== undefined || title !== undefined)
    return refused(
      "Nothing was saved: give the path of a file or folder to save, or --values <json file> alone to save only project values.",
    );
  const valued = await saveValues(
    session,
    session.coordinatorTarget.hostPath(values, cwd),
  );
  if (typeof valued === "string")
    return refused(`Nothing was saved: ${valued}`);
  if (valued.saved.length === 0)
    return refused(["No value was saved.", ...valuedText(valued)].join(" "));
  return { content: valuedText(valued).join(" "), data: { values: valued } };
}

/**
 * builder files save: a file or folder from the coordinator's workspace, saved for the person, with
 * any project values that go with it, or project values alone.
 */
export async function saveCommand(
  session: SessionContext,
  input: Record<string, unknown>,
  cwd: string,
): Promise<ToolResult> {
  const call = SaveCall(input);
  if (call instanceof type.errors) return refused(call.summary);
  const { path } = call;
  if (path === undefined) return saveValuesAlone(session, call, cwd);
  const resolved = await resolveSaveTarget(session, { ...call, path }, cwd);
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
    const files = await appFiles(session.appFolder);
    if (files.length === 0) return "Nothing to save: the app folder is empty.";
    const lost = Object.entries(
      runTargets(session.project.data.values[RUN_VALUE]).targets,
    ).find(
      ([, { folder }]) =>
        folder !== undefined &&
        !files.some(({ path }) => path.startsWith(`${folder}/`)),
    );
    if (lost)
      return `Nothing saved: the project's ${lost[0]} app lives in app/${String(lost[1].folder)}, which is now empty. Put it back first.`;
    const title =
      given.title ?? session.project.artifact("app")?.title ?? "App";
    const filed = await session.project.file(
      {
        kind: "app",
        title,
        content: await appBundle(session.appFolder, files),
      },
      writtenFor(given.run),
    );
    session.preview.bumpRevision();
    return {
      artifactId: filed.artifactId,
      kind: "app",
      title: filed.title,
      version: filed.version,
    };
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

/**
 * Writes what a designer's run was started for into the design it made, over anything the designer
 * wrote there, so a design always says truly which form factor it is for.
 */
async function writeFormFactors(
  session: SessionContext,
  folder: string,
  run: RunRecord,
): Promise<void> {
  const given = await insideReach(
    session,
    join(session.workspaceOf(run), INPUTS_DIRECTORY, FORM_FACTOR_FILE),
  );
  if (given === undefined) return;
  const text = await readFileNoFollow(given);
  await rm(join(folder, FORM_FACTOR_FILE), { recursive: true, force: true });
  await safeWriteInside(folder, FORM_FACTOR_FILE, text);
}

/** The form factors a design folder's form-factor.json names, undefined without one, or why it is refused. */
async function folderFormFactors(
  session: SessionContext,
  folder: string,
  kind: string,
  run: RunRecord | undefined,
): Promise<string[] | string | undefined> {
  if (!isDesign({ kind })) return undefined;
  if (run !== undefined) await writeFormFactors(session, folder, run);
  const path = join(folder, FORM_FACTOR_FILE);
  if (!(await Bun.file(path).exists())) return undefined;
  if (!(await insideReach(session, path)))
    return "That form-factor.json is outside your workspace.";
  const read = FormFactorFile(await Bun.file(path).text());
  if (read instanceof type.errors)
    return `Nothing to save: form-factor.json is unreadable: ${read.summary}. Save the designer's own folder instead, ${AGENTS_FOLDER}/<id>/out: Builder writes its form-factor.json.`;
  return read.map(formFactorKey);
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
  const formFactors = await folderFormFactors(
    session,
    folder,
    given.kind,
    given.run,
  );
  if (typeof formFactors === "string") return formFactors;
  const { previous } = given;
  if (previous && isDesign(previous)) {
    const held = formFactorsOf(previous.versions.at(-1));
    const made = formFactorsOf({ formFactors });
    if (held.join() !== made.join())
      return `Nothing to save: ${previous.artifactId} is the design for ${held.map(formFactorText).join(" and ")}, and this one is for ${made.map(formFactorText).join(" and ")}. Save it again without --id, and it is kept beside that one.`;
  }
  const prior =
    given.previous ??
    (given.kind === FILE_KIND
      ? undefined
      : sameWork(session.project.data.artifacts, { ...given, formFactors }));
  const files = await fileFolder(
    session.core,
    session.project.id,
    folder,
    prior?.versions.at(-1)?.files?.id,
  );
  const filed = await session.project.file(
    {
      kind: given.kind,
      title: given.title,
      content: given.content,
      files,
      ...(formFactors ? { formFactors } : {}),
      ...(given.run?.idea ? { idea: given.run.idea } : {}),
      ...(given.previous ? { artifactId: given.previous.artifactId } : {}),
    },
    writtenFor(given.run),
  );
  return {
    artifactId: filed.artifactId,
    kind: given.kind,
    title: filed.title,
    version: filed.version,
  };
}

// Protected values that deploy skills may clear to null, but never set to a non-null value.
const NULL_CLEARABLE_VALUES: ReadonlySet<string> = new Set([
  "publish.keep",
  "cloudflare.terms",
  "digitalocean.choice",
]);

const PUBLISH_GO_AHEAD_KEY = "publish.go-ahead";

function isBlockedValue(
  catalog: Catalog,
  name: string,
  value: unknown,
): boolean {
  // Never allow clearing or corrupting publish.release to reactivate a consumed publish.go-ahead.
  if (name === PUBLISH_RELEASE)
    return PublishRelease(value) instanceof type.errors;
  if (value === null && NULL_CLEARABLE_VALUES.has(name)) return false;
  return (
    catalog.values.get(name)?.private === true ||
    catalog.protectedValues.has(name)
  );
}

/** Saves the values in a JSON file that some plugin declares and a model may save. */
async function saveValues(
  session: SessionContext,
  path: string,
): Promise<Valued | string> {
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
  const values: Record<string, unknown> = {};
  const blocked: string[] = [];
  const left: string[] = [];
  for (const [name, raw] of Object.entries(offered)) {
    const declared = asDeclared(session.catalog, name, raw);
    const value =
      name === RUN_VALUE && declared !== null
        ? savedRun(session.project.data.values[RUN_VALUE], declared)
        : declared;
    if (name === RUN_VALUE && typeof value === "string")
      return `${name} is not a run command: ${value}`;
    if (isBlockedValue(session.catalog, name, value)) {
      blocked.push(name);
    } else if (!session.catalog.values.has(name)) {
      left.push(name);
    } else {
      values[name] = value;
    }
  }
  const saved = Object.keys(values);
  for (const check of session.catalog.valueChecks) {
    const problem = check(values, session.project.data.values);
    if (problem !== undefined) return problem;
  }
  if (saved.length > 0) {
    // Recording a completed release consumes the one-shot publish go-ahead in host-owned state.
    const recorded =
      PUBLISH_RELEASE in values
        ? { ...values, [PUBLISH_GO_AHEAD_KEY]: null }
        : values;
    await session.project.record({ type: "values.saved", values: recorded });
  } else if (blocked.length > 0)
    return `${blocked.join(", ")} can only be recorded by a person's decision on screen.`;
  return { saved, left, blocked };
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
    if (isErrorCode(cause, "ENOENT")) return undefined;
    throw cause;
  }
}
