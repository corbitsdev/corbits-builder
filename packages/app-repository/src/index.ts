// A project's saved app: a bare git repository on the data volume, written and read in process.
// No smart-HTTP and no tokens, because only the hub and its worker touch it.
import fs from "node:fs";
import { access, mkdir } from "node:fs/promises";
import { join } from "node:path";
import git, { Errors } from "isomorphic-git";
import { zip } from "@corbits/zip";
import { EXCLUDED } from "./excluded.ts";
import { MAIN, advanceMain, readMain } from "./main-ref.ts";

export { EXCLUDED };

export type AppTree = ReadonlyMap<string, Uint8Array>;

export interface AppRepository {
  head(): Promise<string | undefined>;
  // executable names the tree's paths a checkout makes executable, as scripts and wrappers such as
  // gradlew need to be.
  commit(
    tree: AppTree,
    message: string,
    author: { name: string; email: string },
    options?: { executable?: ReadonlySet<string> },
  ): Promise<{ version: string; changed: boolean }>;
  read(version?: string): Promise<
    | {
        version: string;
        files: AppTree;
        executable: ReadonlySet<string>;
      }
    | undefined
  >;
  readFile(path: string, version?: string): Promise<Uint8Array | undefined>;
  /** A zip of the tree. */
  bundle(version?: string): Promise<Uint8Array>;
}

const COMMIT_ID = /^[0-9a-f]{40}$/;

// What a path in a tree may look like: relative, forward slashes, no empty, `.` or `..` segment,
// so no tree can name a file outside the folder it is checked out into.
const validPath = (path: string) =>
  path.length > 0 &&
  !path.includes("\\") &&
  !path.includes("\0") &&
  path
    .split("/")
    .every((segment) => segment !== "" && segment !== "." && segment !== "..");

// A missing object, a path that is not in the tree, or an id that names a tree or a blob where a
// commit was asked for: each means "no such version or file", not a broken repository.
const absent = (error: unknown) =>
  error instanceof Errors.NotFoundError ||
  error instanceof Errors.ObjectTypeError;

// A file's blob and its git mode.
type Blob = { oid: string; mode: "100644" | "100755" };
type Directory = Map<string, Directory | Blob>;

function nest(blobs: ReadonlyMap<string, Blob>): Directory {
  const root: Directory = new Map();
  for (const [path, blob] of blobs) {
    const segments = path.split("/");
    const name = segments.pop() as string;
    let directory = root;
    for (const segment of segments) {
      const child = directory.get(segment) ?? new Map();
      if (!(child instanceof Map))
        throw new Error(`app_path_conflict: ${path}`);
      directory.set(segment, child);
      directory = child;
    }
    if (directory.has(name)) throw new Error(`app_path_conflict: ${path}`);
    directory.set(name, blob);
  }
  return root;
}

export async function openAppRepository(
  directory: string,
): Promise<AppRepository> {
  const gitdir = directory;
  const cache = {};
  await mkdir(gitdir, { recursive: true });
  try {
    await access(join(gitdir, "HEAD"));
  } catch {
    await git.init({ fs, gitdir, bare: true, defaultBranch: "main" });
  }

  async function writeDirectory(tree: Directory): Promise<string> {
    const entries = [];
    for (const [path, child] of tree)
      entries.push(
        child instanceof Map
          ? {
              mode: "040000",
              path,
              oid: await writeDirectory(child),
              type: "tree" as const,
            }
          : { ...child, path, type: "blob" as const },
      );
    return git.writeTree({ fs, gitdir, tree: entries });
  }

  async function writeTree(
    tree: AppTree,
    executable: ReadonlySet<string>,
  ): Promise<string> {
    const blobs = new Map<string, Blob>();
    for (const [path, bytes] of tree) {
      if (!validPath(path)) throw new Error(`app_path_invalid: ${path}`);
      if (EXCLUDED(path)) continue;
      blobs.set(path, {
        oid: await git.writeBlob({ fs, gitdir, blob: bytes }),
        mode: executable.has(path) ? "100755" : "100644",
      });
    }
    return writeDirectory(nest(blobs));
  }

  async function commitOf(version: string | undefined) {
    const oid = version ?? (await readMain(gitdir));
    if (oid === undefined || !COMMIT_ID.test(oid)) return undefined;
    try {
      return {
        oid,
        commit: (await git.readCommit({ fs, gitdir, oid, cache })).commit,
      };
    } catch (error) {
      if (absent(error)) return undefined;
      throw error;
    }
  }

  async function files(
    treeOid: string,
    prefix = "",
    into = {
      files: new Map<string, Uint8Array>(),
      executable: new Set<string>(),
    },
  ) {
    for (const entry of (
      await git.readTree({ fs, gitdir, oid: treeOid, cache })
    ).tree) {
      const path = prefix + entry.path;
      if (entry.type === "tree") await files(entry.oid, path + "/", into);
      else if (entry.type === "blob") {
        into.files.set(
          path,
          (await git.readBlob({ fs, gitdir, oid: entry.oid, cache })).blob,
        );
        if (entry.mode === "100755") into.executable.add(path);
      }
    }
    return into;
  }

  return {
    head: () => readMain(gitdir),

    async commit(tree, message, author, options) {
      const treeOid = await writeTree(tree, options?.executable ?? new Set());
      for (;;) {
        const parent = await commitOf(undefined);
        if (parent?.commit.tree === treeOid)
          return { version: parent.oid, changed: false };
        const signature = {
          name: author.name,
          email: author.email,
          timestamp: Math.floor(Date.now() / 1000),
          timezoneOffset: 0,
        };
        const version = await git.writeCommit({
          fs,
          gitdir,
          commit: {
            tree: treeOid,
            parent: parent ? [parent.oid] : [],
            author: signature,
            committer: signature,
            message: message.endsWith("\n") ? message : `${message}\n`,
          },
        });
        if (await advanceMain(gitdir, parent?.oid, version))
          return { version, changed: true };
      }
    },

    async read(version) {
      const found = await commitOf(version);
      if (!found) return undefined;
      return { version: found.oid, ...(await files(found.commit.tree)) };
    },

    async readFile(path, version) {
      if (!validPath(path)) return undefined;
      const found = await commitOf(version);
      if (!found) return undefined;
      try {
        return (
          await git.readBlob({
            fs,
            gitdir,
            oid: found.oid,
            filepath: path,
            cache,
          })
        ).blob;
      } catch (error) {
        if (absent(error)) return undefined;
        throw error;
      }
    },

    async bundle(version) {
      const found = await commitOf(version);
      if (!found) throw new Error(`app_version_not_found: ${version ?? MAIN}`);
      const { files: tree } = await files(found.commit.tree);
      return zip(
        [...tree].map(([path, data]) => ({ path, data: new Uint8Array(data) })),
      );
    },
  };
}
