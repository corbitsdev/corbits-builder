import { rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { appFiles } from "@corbits-builder/isolation/preview-runner";
import type { Concept, Filed, FiledVersion } from "@corbits-builder/plugin";
import {
  bundleFiles,
  INPUTS_DIRECTORY,
} from "@corbits-builder/schemas/app-files";
import { AppBundle, MATERIAL_KIND } from "@corbits-builder/schemas/artifact";
import { type } from "arktype";
import { readFiled, unpackFolder } from "./files.ts";
import { formFactorsOf, sameWork } from "./project-types.ts";
import { FILE_KIND, readRunBytes, type Project } from "./project.ts";
import {
  isLexicallyInside,
  need,
  safeMkdirInside,
  safeWriteInside,
  writeBundle,
  type SessionContext,
} from "./shared.ts";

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
  designs: readonly { path: string; about: string; version: number }[],
) {
  const lines = documents.map(
    ({ kind, version }) =>
      `- ${inputPath(kind)}: ${INPUTS[kind].use} (version ${version})`,
  );
  for (const { path, about, version } of designs)
    lines.push(
      `- ${path}/DESIGN.md and the mockup ${path}/index.html: the approved design${designs.length > 1 ? ` for ${about}` : ""}: its tokens (exact CSS in ${path}/tokens.css), screens, states and flows (version ${version})`,
    );
  return `Start here, read-only in your workspace:\n${lines.join("\n")}\n\n`;
}

// Where an agent finds the chosen design's files, and each filed document. An agent working in the
// app finds the design in .builder, as its assignment and the starter's notes say.
export const DESIGN_INPUTS = ".inputs/design";
const APP_DESIGN = ".builder";

/** Where each design sits under `base`: base itself for a project's only design, else a folder each. */
export function designPaths(
  base: string,
  artifacts: readonly { artifactId: string; kind: string; title: string }[],
): ReadonlyMap<string, string> {
  const designs = artifacts.filter(({ kind }) => kind === "design");
  const taken = new Set<string>();
  return new Map(
    designs.map(({ artifactId, title }) => {
      if (designs.length === 1) return [artifactId, base];
      const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const name = taken.has(slug) ? `${slug}-${artifactId}` : slug;
      taken.add(name);
      return [artifactId, `${base}/${name}`];
    }),
  );
}

const InputsModule = type({ default: "Function" });
const StringRecord = type.Record("string", "string");

const documentPath = (kind: string) =>
  isInputKind(kind) ? inputPath(kind) : `.inputs/${kind}.md`;

type CachedArtifact = { sha256: string; path: string };
const writtenArtifacts = new Map<string, Map<string, CachedArtifact>>();
const writtenFilesManifest = new Map<string, string>();

export function clearInputsCache(workspace: string) {
  writtenArtifacts.delete(workspace);
  writtenFilesManifest.delete(workspace);
}

async function removeStalePath(workspace: string, relPath: string) {
  const target = resolve(workspace, relPath);
  if (!isLexicallyInside(workspace, target)) return;
  await rm(target, { recursive: true, force: true });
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
  if (artifact.kind === MATERIAL_KIND) return `.inputs/files/${artifact.title}`;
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
          ? join(
              need(
                designPaths(DESIGN_INPUTS, session.listed()).get(artifactId),
              ),
              "DESIGN.md",
            )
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
      const listed = session.listed();
      const paths = designPaths(APP_DESIGN, listed);
      const designs = design
        ? listed.flatMap((item) => {
            const path = paths.get(item.artifactId);
            // A design for several form factors gives way to a later one made for one of them.
            const about = formFactorsOf(item).filter(
              (is) =>
                !listed.some(
                  (later) =>
                    later.kind === "design" &&
                    later.filedAt > item.filedAt &&
                    formFactorsOf(later).includes(is),
                ),
            );
            return path === undefined || about.length === 0
              ? []
              : [{ path, about: about.join(" and "), version: item.version }];
          })
        : [];
      if (staged.length === 0 && designs.length === 0) return undefined;
      return startHere(staged, designs);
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
  const all = session.listed();
  const designsAt = designPaths(designAt, all);
  // After a restart the cache no longer says an only design was unpacked in designAt itself.
  if (designsAt.size > 1 && cache.size === 0)
    await removeStalePath(workspace, designAt);
  const items = all
    .filter(
      ({ kind }) => kind !== "design_option" && !(kind === "app" && hasApp),
    )
    .map((listed) => {
      const artifact = need(session.project.artifact(listed.artifactId));
      const hasFiles = artifact.versions.at(-1)?.files !== undefined;
      const path = artifactInputPath(
        { ...listed, hasFiles },
        designsAt.get(listed.artifactId) ?? designAt,
      );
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
      [...stalePaths].map((stale) => removeStalePath(workspace, stale)),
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
      const read = await session.project.content(item.artifact);
      if (!read) return;
      if (item.kind === "design") {
        if (read.version.files)
          await unpackFolder(
            session.core,
            read.version.files,
            await safeMkdirInside(workspace, item.path),
            designAt === APP_DESIGN ? { excludeShots: true } : undefined,
          );
        else
          await safeWriteInside(
            workspace,
            join(item.path, "DESIGN.md"),
            read.content,
          );
      } else if (read.version.files) {
        await unpackFolder(
          session.core,
          read.version.files,
          await safeMkdirInside(workspace, item.path),
        );
      } else if (item.kind === "app") {
        const appDir = await safeMkdirInside(workspace, item.path);
        const files = Object.entries(
          bundleFiles(AppBundle.assert(JSON.parse(read.content))),
        );
        await Promise.all(
          files.map(([file, data]) => safeWriteInside(appDir, file, data)),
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
    await removeStalePath(workspace, ".inputs/files.md");
    writtenFilesManifest.delete(workspace);
  }
}

/**
 * Puts what an agent works from into its workspace: every saved file in .inputs, the skill packs
 * its action lists, what its plugin's inputs module makes, and for a designer whose concept is
 * already saved, that design in out/ to carry on from.
 */
export async function seed(
  session: SessionContext,
  workspace: string,
  designs: boolean,
  concept: Concept | undefined,
  inputsModule: string | null,
  inApp: boolean,
) {
  await writeInputs(
    session,
    workspace,
    inApp ? APP_DESIGN : DESIGN_INPUTS,
    inApp,
  );
  if (inputsModule) {
    const rawModule: unknown = await import(
      join(import.meta.dir, "..", "..", "..", "..", "plugins", inputsModule)
    );
    const made = InputsModule.assert(rawModule);
    const result: unknown = await Reflect.apply(made.default, undefined, [
      workspace,
      { values: session.project.data.values, ...(concept ? { concept } : {}) },
    ]);
    await writeBundle(
      await safeMkdirInside(workspace, ".inputs"),
      StringRecord.assert(result),
    );
  }
  const { artifacts } = session.project.data;
  let option: (typeof artifacts)[number] | undefined;
  if (designs && concept)
    option = concept.formFactors
      ? sameWork(artifacts, {
          kind: "design_option",
          title: concept.label,
          formFactors: [...concept.formFactors],
        })
      : artifacts.find(
          (each) =>
            each.kind === "design_option" && each.title === concept.label,
        );
  const saved = option?.versions.at(-1)?.files;
  if (saved)
    await unpackFolder(
      session.core,
      saved,
      await safeMkdirInside(workspace, "out"),
    );
}

const SETUP_MS = 300_000;

export async function hydrateAppFolder(
  project: Project,
  appFolder: string,
): Promise<boolean> {
  if ((await appFiles(appFolder)).length > 0) return true;
  const app = project.artifact("app");
  const read = app && (await project.content(app));
  if (!read) return false;
  for (const [path, data] of Object.entries(
    bundleFiles(AppBundle.assert(JSON.parse(read.content))),
  ))
    await safeWriteInside(appFolder, path, data);
  return true;
}

export async function startApp(
  session: SessionContext,
  root: string,
): Promise<string> {
  if (await hydrateAppFolder(session.project, session.appFolder)) return "";
  const name = session.project.data.values["stack.starter"];
  const starterName = typeof name === "string" ? name : undefined;
  const starter =
    starterName !== undefined
      ? session.catalog.appStarters.get(starterName)
      : undefined;
  if (!starter || starterName === undefined) return "";
  await writeBundle(session.appFolder, starter.files);
  const { target, close } = await session.sandbox(root, [], session.appFolder);
  try {
    const { code, output } = await target.exec(starter.setup, {
      timeoutMs: SETUP_MS,
    });
    if (code === 0) return "";
    return `Builder wrote the ${starterName} starter into your workspace, but \`${starter.setup}\` failed with exit code ${String(code)}:\n${output.slice(-2000)}`;
  } finally {
    await close();
  }
}
