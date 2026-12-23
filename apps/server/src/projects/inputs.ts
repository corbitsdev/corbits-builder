import { lstat, readdir } from "node:fs/promises";
import { join, relative, resolve, sep } from "node:path";
import { appFiles } from "@corbits-builder/isolation/preview-runner";
import type { Concept, Filed, FiledVersion } from "@corbits-builder/plugin";
import {
  BOOKKEEPING_DIRECTORIES,
  DOCUMENTS_DIRECTORY,
  PROTECTED_PATHS,
  BOOKKEEPING_MARK,
  holdsApp,
  INPUTS_DIRECTORY,
} from "@corbits-builder/schemas/app-files";
import {
  type DesignFormFactor,
  MATERIAL_KIND,
} from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import { carriedDesign } from "./design-form-factors.ts";
import { documentsIn, isBuildersFolder, namesGit } from "./app-folder.ts";
import { readFiled, unpackFolder } from "./files.ts";
import { FILE_KIND, readRunBytes, type Project } from "./project.ts";
import {
  isErrnoCode,
  safeReadInside,
  safeRemoveInside,
  safeWriteInside,
  writeBundle,
} from "@corbits-builder/isolation/safe-files";
import { need, type SessionContext } from "./shared.ts";

const INPUTS = {
  problem_brief: {
    file: "brief.md",
    use: "the problem, who has it and what success looks like",
  },
  constraints: {
    file: "constraints.md",
    use: "the bounds the project works within and why",
  },
  approaches: {
    file: "approaches.md",
    use: "the chosen way to build it and the alternatives set aside",
  },
  product_requirements: {
    file: "requirements.md",
    use: "who uses it, what they can do, its rules and hosting needs",
  },
  build_plan: {
    file: "build-plan.md",
    use: "the decisions on how it is built, the build order and the acceptance checklist",
  },
} as const;

export type InputKind = keyof typeof INPUTS;

export const isInputKind = (kind: string): kind is InputKind =>
  Object.hasOwn(INPUTS, kind);

export const inputPath = (kind: InputKind) =>
  `${INPUTS_DIRECTORY}/${INPUTS[kind].file}`;

function inputFile(document: {
  kind: string;
  version: number;
  content: string;
}) {
  return `Filed ${document.kind}, version ${document.version}.\n\n${document.content}`;
}

function startHere(
  documents: readonly { kind: InputKind; version: number }[],
  design?: { title: string; version: number; hasFormFactors: boolean },
) {
  const lines = documents.map(
    ({ kind, version }) =>
      `- ${inputPath(kind)}: ${INPUTS[kind].use} (version ${version})`,
  );
  if (design?.hasFormFactors)
    lines.push(
      `- .builder/DESIGN.md: the approved design "${design.title}" version ${design.version}: its tokens (exact CSS in .builder/tokens.css), and the screens, states and flows of each form factor. Build from the mockups listed below alone, each at all of its listed sizes, on the stack agreed with the person: their HTML is only a preview. .builder/index.html is only an overview of them, so where a skill names it, use the listed page`,
    );
  else if (design !== undefined)
    lines.push(
      `- .builder/DESIGN.md and the mockup .builder/index.html: the approved design: its tokens (exact CSS in .builder/tokens.css), screens, states and flows (version ${design.version})`,
    );
  return `Start here, read-only in your workspace:\n${lines.join("\n")}\n\n`;
}

// Where an agent finds the chosen design's files, and each filed document. An agent working in the
// app finds the design in .builder, as its assignment and the starter's notes say.
export const DESIGN_INPUTS = ".inputs/design";
const APP_DESIGN = ".builder";
const InputsModule = type({ default: "Function" });
const StringRecord = type.Record("string", "string");

const documentPath = (kind: string) =>
  isInputKind(kind) ? inputPath(kind) : `.inputs/${kind}.md`;

/** Where an attached file is, renamed when its own name would make a repository of the folder. */
export const materialPath = (title: string) =>
  `.inputs/files/${namesGit(title) ? `_${title}` : title}`;

type CachedArtifact = { sha256: string; path: string };
const writtenArtifacts = new Map<string, Map<string, CachedArtifact>>();
const writtenFilesManifest = new Map<string, string>();

export function clearInputsCache(workspace: string) {
  writtenArtifacts.delete(workspace);
  writtenFilesManifest.delete(workspace);
}

function artifactInputPath(
  artifact: {
    artifactId: string;
    kind: string;
    title: string;
    hasFiles: boolean;
  },
  designAt: string,
): string {
  if (artifact.kind === "design") return designAt;
  if (artifact.hasFiles) return `.inputs/saved/${artifact.artifactId}`;
  if (artifact.kind === "app") return ".inputs/app";
  if (artifact.kind === MATERIAL_KIND) return materialPath(artifact.title);
  return artifact.kind === FILE_KIND
    ? `.inputs/saved/${artifact.artifactId}.md`
    : documentPath(artifact.kind);
}

export function filed(session: SessionContext): Filed {
  const latest = new Map(
    session.listed().map(
      (item) =>
        [
          item.kind,
          {
            artifactId: item.artifactId,
            version: item.version,
            sha256: item.sha256,
          },
        ] as const,
    ),
  );
  return {
    versions: latest,
    approved: (kind) => session.project.artifact(kind)?.approvedVersion,
    document: ({ artifactId }: FiledVersion) => {
      const artifact = need(session.project.artifact(artifactId));
      const path =
        artifact.kind === "design"
          ? join(DESIGN_INPUTS, "DESIGN.md")
          : documentPath(artifact.kind);
      return { kind: artifact.kind, title: artifact.title, path };
    },
    // A design's content is its DESIGN.md; its tokens.css is among its saved files.
    design: async (version) => {
      const artifact = need(session.project.artifact(version.artifactId));
      const read = need(
        await session.project.content(artifact, version.version),
      );
      const styles = read.version.files
        ? (await readFiled(session.core, read.version.files))["tokens.css"]
        : undefined;
      return {
        title: artifact.title,
        tokens: read.content,
        ...(styles ? { styles: new TextDecoder().decode(styles) } : {}),
      };
    },
    startHere: (kinds, design) => {
      const staged = kinds.filter(isInputKind).flatMap((kind) => {
        const version = latest.get(kind);
        return version ? [{ kind, version: version.version }] : [];
      });
      const chosen = design ? latest.get("design") : undefined;
      if (staged.length === 0 && chosen === undefined) return undefined;
      const artifact =
        chosen && need(session.project.artifact(chosen.artifactId));
      return startHere(
        staged,
        artifact && {
          title: artifact.title,
          version: chosen.version,
          hasFormFactors:
            artifact.versions.at(-1)?.files?.formFactors !== undefined,
        },
      );
    },
  };
}

/**
 * Writes the latest version of every saved file into a workspace's .inputs, with files.md listing
 * them: documents as Markdown, the chosen design at designAt, the person's attachments as their
 * own bytes in .inputs/files, the app's files in .inputs/app unless the workspace has the app
 * itself, and any other folder in .inputs/saved.
 */
export async function writeInputs(
  session: SessionContext,
  workspace: string,
  designAt: string,
  hasApp: boolean,
) {
  let cache = writtenArtifacts.get(workspace);
  if (!cache) {
    cache = new Map();
    writtenArtifacts.set(workspace, cache);
  }
  const items = session
    .listed()
    .filter(
      ({ kind }) => kind !== "design_option" && !(kind === "app" && hasApp),
    )
    .map((listed) => {
      const artifact = need(session.project.artifact(listed.artifactId));
      const hasFiles = artifact.versions.at(-1)?.files !== undefined;
      const path = artifactInputPath({ ...listed, hasFiles }, designAt);
      return { ...listed, artifact, path };
    });

  const currentIds = new Set(items.map((item) => item.artifactId));
  const activePaths = new Set(items.map((item) => item.path));
  const stalePaths = new Set<string>();
  for (const [artifactId, cached] of cache) {
    if (!currentIds.has(artifactId)) {
      if (!activePaths.has(cached.path)) stalePaths.add(cached.path);
      cache.delete(artifactId);
    }
  }
  for (const item of items) {
    const cached = cache.get(item.artifactId);
    if (cached && cached.path !== item.path && !activePaths.has(cached.path))
      stalePaths.add(cached.path);
  }
  if (stalePaths.size > 0)
    await Promise.all(
      [...stalePaths].map((stale) =>
        safeRemoveInside(workspace, stale, { recursive: true }),
      ),
    );

  const changed = items.filter((item) => {
    const cached = cache.get(item.artifactId);
    return (
      !cached || cached.sha256 !== item.sha256 || cached.path !== item.path
    );
  });

  const written = new Set<string>();
  await Promise.all(
    changed.map(async (item) => {
      if (item.kind === MATERIAL_KIND) {
        const blob = item.artifact.versions.at(-1)?.blob;
        const bytes =
          blob &&
          (await readRunBytes(session.core, session.project.coreRunId, blob));
        if (!bytes) return;
        await safeWriteInside(workspace, item.path, bytes);
        cache.set(item.artifactId, { sha256: item.sha256, path: item.path });
        return;
      }
      if (item.kind === "app" && !item.artifact.versions.at(-1)?.files) {
        const saved = await session.project.appFiles(item.artifact);
        if (!saved) return;
        await writeBundle(
          workspace,
          Object.fromEntries(saved.files),
          item.path,
        );
        cache.set(item.artifactId, { sha256: item.sha256, path: item.path });
        return;
      }
      const read = await session.project.content(item.artifact);
      if (!read) return;
      if (item.kind === "design") {
        if (read.version.files)
          await unpackFolder(
            session.core,
            read.version.files,
            workspace,
            designAt,
            designAt === APP_DESIGN ? { excludeShots: true } : undefined,
          );
        else
          await safeWriteInside(
            workspace,
            join(designAt, "DESIGN.md"),
            read.content,
          );
      } else if (read.version.files) {
        await unpackFolder(
          session.core,
          read.version.files,
          workspace,
          item.path,
        );
      } else {
        await safeWriteInside(
          workspace,
          item.path,
          inputFile({
            kind: item.kind,
            version: read.version.version,
            content: read.content,
          }),
        );
      }
      cache.set(item.artifactId, { sha256: item.sha256, path: item.path });
      written.add(item.artifactId);
    }),
  );

  const lines = items
    .filter(
      (item) => cache.has(item.artifactId) || written.has(item.artifactId),
    )
    .map(
      (item) =>
        `- ${item.artifactId} v${String(item.version)}, ${item.kind}, "${item.title}": ${item.path}`,
    );

  if (lines.length > 0) {
    const manifest = `# Saved files\n\nThe latest version of each: id, kind, title, and where it is here.\n\n${lines.join("\n")}\n`;
    if (writtenFilesManifest.get(workspace) !== manifest) {
      await safeWriteInside(workspace, ".inputs/files.md", manifest);
      writtenFilesManifest.set(workspace, manifest);
    }
  } else if (writtenFilesManifest.has(workspace)) {
    await safeRemoveInside(workspace, ".inputs/files.md");
    writtenFilesManifest.delete(workspace);
  }
}

type AgentSetUp = { designs: boolean; inputs: string | null; inApp: boolean };

/**
 * Puts what an agent works from into its workspace: every saved file in .inputs, the skill packs
 * its action lists, what its plugin's inputs module makes, and for a designer whose concept is
 * already saved, that design in out/ to carry on from.
 */
export async function seed(
  session: SessionContext,
  workspace: string,
  { designs, inputs, inApp }: AgentSetUp,
  concept: Concept | undefined,
  formFactors: readonly DesignFormFactor[],
) {
  // Before, so a working folder replaced by a link is refused before stale inputs are removed from
  // it; after, since that removal and the coder can both take a mark away.
  const worksInPlace = inApp && session.worksInPlace;
  if (worksInPlace) await markWorkingFolders(workspace, "fail");
  await writeInputs(
    session,
    workspace,
    inApp ? APP_DESIGN : DESIGN_INPUTS,
    inApp,
  );
  if (inputs) {
    const rawModule: unknown = await import(
      join(import.meta.dir, "..", "..", "..", "..", "plugins", inputs)
    );
    const made = InputsModule.assert(rawModule);
    const result: unknown = await Reflect.apply(made.default, undefined, [
      workspace,
      {
        values: session.project.data.values,
        ...(concept ? { concept } : {}),
        worksInPlace,
        isolation:
          (inApp ? session.options.appFolder?.isolation() : undefined) ??
          "sandbox",
      },
    ]);
    await writeBundle(workspace, StringRecord.assert(result), ".inputs");
  }
  const option =
    designs && concept
      ? session.project.data.artifacts.find(
          (each) =>
            each.kind === "design_option" && each.title === concept.label,
        )
      : undefined;
  const last = option?.versions.at(-1);
  if (last?.files) {
    const carried = await carriedDesign(
      session.core,
      last.files,
      formFactors,
      join(workspace, ".inputs", "start"),
    );
    if (carried === undefined)
      await unpackFolder(session.core, last.files, workspace, "out");
    else
      await writeBundle(
        workspace,
        Object.fromEntries(
          Object.entries(carried).filter(([path]) => !namesGit(path)),
        ),
        "out",
      );
  }
  if (worksInPlace) await markWorkingFolders(workspace, "fail");
}

// Whether something other than what `is` asks for is at a path.
async function isTaken(
  path: string,
  is: "isDirectory" | "isFile",
): Promise<boolean> {
  try {
    return !(await lstat(path))[is]();
  } catch {
    return false;
  }
}

/** A working folder of Builder's that it would have to write through a link or over another file. */
export class WorkingFolderRefused extends Error {}

/**
 * Makes Builder's working folders in a folder of the person's, each holding the mark, so git leaves
 * them out of the person's status. Nothing is written through a link: a working folder or mark that
 * is one, or that cannot be written, fails the call, or with "skip" is left as it is.
 */
export async function markWorkingFolders(
  folder: string,
  refused: "fail" | "skip",
): Promise<void> {
  for (const name of BOOKKEEPING_DIRECTORIES) {
    const mark = join(name, ".gitignore");
    const held = await safeReadInside(folder, mark);
    if (held && new TextDecoder().decode(held) === BOOKKEEPING_MARK) continue;
    try {
      await safeWriteInside(folder, mark, BOOKKEEPING_MARK);
    } catch (cause) {
      if (refused === "skip") continue;
      if (
        !(await isTaken(join(folder, name), "isDirectory")) &&
        !(await isTaken(join(folder, mark), "isFile"))
      )
        throw cause;
      throw new WorkingFolderRefused(
        `Builder's working folder ${join(folder, name)} is a link or holds one, so nothing was written there. Remove it and try again.`,
        { cause },
      );
    }
  }
}

const SETUP_MS = 300_000;

const BOOKKEEPING: ReadonlySet<string> = new Set(BOOKKEEPING_DIRECTORIES);

/**
 * Whether a folder holds anything besides its repository, Builder's marked working folders and
 * documents, and what `holdsApp` counts as no app. It is read raw rather than through appFiles, so one
 * holding only files the app listing leaves out, such as a .env, is never written over by a starter.
 */
export async function holdsPersonsFiles(folder: string): Promise<boolean> {
  let entries;
  try {
    entries = await readdir(folder, { withFileTypes: true });
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT")) return false;
    throw cause;
  }
  for (const entry of entries) {
    if (entry.name === ".git" || !holdsApp([entry.name])) continue;
    if (
      BOOKKEEPING.has(entry.name) &&
      (await isBuildersFolder(join(folder, entry.name)))
    )
      continue;
    if (
      entry.name === DOCUMENTS_DIRECTORY &&
      (await documentsIn(folder)) !== undefined
    )
      continue;
    return true;
  }
  return false;
}

// What a saved app may not write into in an app folder.
const NOT_THE_APPS = [...PROTECTED_PATHS, ...BOOKKEEPING_DIRECTORIES] as const;

/**
 * Whether a saved app's file belongs to the app: an imported one could otherwise plant a git hook, a
 * skill or an input. The volume says what a name refers to, since one that ignores case has several
 * names for each folder. A .git at any depth is refused by its name, as it may not exist yet.
 */
async function appFileFilter(
  appFolder: string,
): Promise<(path: string) => Promise<boolean>> {
  const identity = async (name: string) => {
    try {
      const { dev, ino } = await lstat(join(appFolder, name));
      return `${String(dev)}:${String(ino)}`;
    } catch (cause) {
      if (isErrnoCode(cause, "ENOENT")) return undefined;
      throw cause;
    }
  };
  const reserved = new Set(await Promise.all(NOT_THE_APPS.map(identity)));
  reserved.delete(undefined);
  return async (path) => {
    const inside = relative(appFolder, resolve(appFolder, path));
    return (
      !namesGit(inside) &&
      !reserved.has(await identity(inside.split(sep)[0] ?? ""))
    );
  };
}

/**
 * Whether the app folder holds an app, writing the last saved app into an empty one when
 * `restore` is set. A folder of the person's is restored into only when Builder has just made it.
 */
export async function hydrateAppFolder(
  project: Project,
  appFolder: string,
  restore: boolean,
): Promise<boolean> {
  if (!restore) return holdsPersonsFiles(appFolder);
  if ((await appFiles(appFolder)).length > 0) return true;
  const app = project.artifact("app");
  const saved = app && (await project.appFiles(app));
  if (!saved) return false;
  const isAppFile = await appFileFilter(appFolder);
  for (const [path, data] of saved.files)
    if (await isAppFile(path)) await safeWriteInside(appFolder, path, data);
  return true;
}

// A starter's .gitignore adds its lines to the one the person already has.
async function keepingOwnGitignore(
  appFolder: string,
  files: Readonly<Record<string, string>>,
): Promise<Readonly<Record<string, string>>> {
  const theirs = files[".gitignore"];
  const own = await safeReadInside(appFolder, ".gitignore");
  if (theirs === undefined || own === undefined) return files;
  const text = new TextDecoder().decode(own);
  const present = new Set(text.split("\n").map((line) => line.trim()));
  const added = theirs
    .split("\n")
    .filter((line) => line.trim() !== "" && !present.has(line.trim()));
  if (added.length === 0) return { ...files, ".gitignore": text };
  const joined = text === "" || text.endsWith("\n") ? text : `${text}\n`;
  return { ...files, ".gitignore": `${joined}${added.join("\n")}\n` };
}

export async function startApp(
  session: SessionContext,
  runId: string,
  root: string,
): Promise<string> {
  if (
    await hydrateAppFolder(
      session.project,
      session.appFolder,
      !session.worksInPlace,
    )
  )
    return "";
  const name = session.project.data.values["stack.starter"];
  const starterName = typeof name === "string" ? name : undefined;
  const starter =
    starterName !== undefined
      ? session.catalog.appStarters.get(starterName)
      : undefined;
  if (!starter || starterName === undefined) return "";
  await writeBundle(
    session.appFolder,
    session.worksInPlace
      ? await keepingOwnGitignore(session.appFolder, starter.files)
      : starter.files,
  );
  const signal = session.renewAppWriterSignal(runId);
  const { target, close } = await session.sandbox(root, [], session.appFolder);
  try {
    const { code, output } = await target.exec(starter.setup, {
      timeoutMs: SETUP_MS,
      signal,
    });
    if (code === 0) return "";
    if (signal.aborted)
      return `Builder wrote the ${starterName} starter into your workspace. Its setup, \`${starter.setup}\`, was stopped before it finished because the person turned the sandbox on. Your commands run sandboxed: run the setup again before you build.`;
    return `Builder wrote the ${starterName} starter into your workspace, but \`${starter.setup}\` failed with exit code ${String(code)}:\n${output.slice(-2000)}`;
  } finally {
    await close();
  }
}
