// A project's saved app: the bare repository at app-repositories/<projectId>.git on the data
// volume, read and written in process through @corbits-builder/app-repository.
import { access } from "node:fs/promises";
import { join } from "node:path";
import {
  openAppRepository,
  type AppRepository,
} from "@corbits-builder/app-repository";
import type { AppBundle } from "@corbits-builder/schemas/artifact";
import {
  EXCLUDED_DIRECTORIES,
  addBundleFile,
  bundleContent,
  excludedFile,
  holdsApp,
} from "@corbits-builder/schemas/app-files";

/** Who the hub's own commits are by. */
export const HUB_AUTHOR = { name: "Builder", email: "builder@localhost" };

export class AppRepositoryError extends Error {
  constructor(
    readonly status: 403 | 409 | 503,
    readonly code: string,
    options?: ErrorOptions,
  ) {
    super(code, options);
  }
}

/** The project's app repository, which the hub and every worker open on the shared volume. */
export const appRepositoryPath = (dataDir: string, projectId: string) =>
  join(dataDir, "app-repositories", `${encodeURIComponent(projectId)}.git`);

const encoder = new TextEncoder();

async function existing(dataDir: string, projectId: string) {
  const path = appRepositoryPath(dataDir, projectId);
  try {
    await access(join(path, "HEAD"));
  } catch {
    return undefined;
  }
  return openAppRepository(path);
}

/**
 * The app a version of the repository holds, as a snapshot files it: the excluded directories and
 * files left out and held to the app limit. Undefined while it holds no app.
 */
function appOf(files: ReadonlyMap<string, Uint8Array>) {
  const collected: Required<AppBundle> = { files: {}, binary: {} };
  for (const [path, bytes] of files) {
    const segments = path.split("/");
    const name = segments.at(-1)!;
    if (
      segments.slice(0, -1).some((segment) => EXCLUDED_DIRECTORIES.has(segment))
    )
      continue;
    if (excludedFile(name)) continue;
    addBundleFile(collected, path, bytes);
  }
  return holdsApp(Object.keys(collected.files))
    ? bundleContent(collected)
    : undefined;
}

/**
 * The tip of the project's app repository's main with the app it holds, or undefined while the
 * project has saved nothing. A repository that cannot be read is the app_repository_unreadable
 * error, caused by the failure.
 */
export async function readAppRepository(dataDir: string, projectId: string) {
  try {
    const repository = await existing(dataDir, projectId);
    const main = await repository?.read();
    if (main === undefined) return undefined;
    return { commit: main.version, app: appOf(main.files) };
  } catch (error) {
    throw new AppRepositoryError(503, "app_repository_unreadable", {
      cause: error,
    });
  }
}

/**
 * Writes files into one folder of the app on the project's main as the hub, and answers main's
 * commit after. Files main holds already are not written again, so saving the same folder twice
 * adds no version. Undefined while main holds no app.
 */
export async function saveAppFolder(
  dataDir: string,
  args: {
    projectId: string;
    folder: string;
    files: Readonly<Record<string, string>>;
  },
) {
  const repository = await existing(dataDir, args.projectId);
  const main = await repository?.read();
  if (!repository || !main || !appOf(main.files)) return undefined;
  const tree = new Map(main.files);
  for (const [path, text] of Object.entries(args.files))
    tree.set(`${args.folder}/${path}`, encoder.encode(text));
  const { version } = await repository.commit(
    tree,
    `Update ${args.folder}`,
    HUB_AUTHOR,
    { executable: main.executable },
  );
  return version;
}

/**
 * A first build begins from the starter its run named: while main holds no app, the hub commits the
 * starter's files as the project's first code, before the build's workspace is opened from it.
 */
export async function seedStarter(
  repository: AppRepository,
  starter: { name: string; files: Readonly<Record<string, string>> },
) {
  const main = await repository.read();
  if (main && holdsApp([...main.files.keys()])) return;
  const tree = new Map(main?.files ?? []);
  for (const [path, text] of Object.entries(starter.files))
    tree.set(path, encoder.encode(text));
  await repository.commit(
    tree,
    `Start from the ${starter.name} starter`,
    HUB_AUTHOR,
    { executable: main?.executable ?? new Set() },
  );
}

/** The project's app repository, created on first use. */
export const projectAppRepository = (dataDir: string, projectId: string) =>
  openAppRepository(appRepositoryPath(dataDir, projectId));
