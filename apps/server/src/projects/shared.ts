import { constants } from "node:fs";
import { lstat, mkdir, open, realpath, unlink } from "node:fs/promises";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { AgentLoop, Model } from "@corbits-builder/ai";
import type { Working } from "@corbits-builder/plugin";
import type { PlanViewStep } from "@corbits-builder/schemas/plan";
import type { Forwarder } from "../credentials/forward.ts";
import type { Catalog } from "../plugins/catalog.ts";
import type { Preview } from "@corbits-builder/isolation/preview-runner";
import type { Target, TargetOptions } from "@corbits-builder/isolation/target";
import type { HostTool, ToolResult } from "@corbits-builder/isolation/tools";
import type { PluginAccess } from "../settings/settings.ts";
import type { Cards, factsOf, listedArtifacts } from "./plan.ts";
import type { Project, RunRecord } from "./project.ts";

export type SessionOptions = {
  dataDirectory: string;
  model: Model;
  access: PluginAccess;
  tenantId: string;
  userId?: string;
  // Sends an agent's requests on with its plugin's credentials, so no secret enters a sandbox.
  forwarder: Forwarder;
};

export type Live = { record: RunRecord; loop: AgentLoop; close(): Promise<void> };

/** The Session surface read by session/* helpers without importing session.ts. */
export type SessionContext = {
  readonly project: Project;
  readonly options: SessionOptions;
  readonly live: Map<string, Live>;
  readonly catalog: Catalog;
  readonly appFolder: string;
  readonly coordinatorWorkspace: string;
  readonly coordinatorTarget: Target;
  readonly preview: Preview;
  readonly previewTool: HostTool;
  readonly isClosed: boolean;
  readonly isStopping: boolean;
  linkAgent(runId: string, workspace: string): Promise<void>;
  sandbox(
    root: string,
    tools: readonly HostTool[],
    workspace?: string,
    reach?: Pick<TargetOptions, "writable" | "readable">,
  ): Promise<{ target: Target; close: () => Promise<void> }>;
  note(text: string, wakes?: boolean): Promise<void>;
  listed(): ReturnType<typeof listedArtifacts>;
  facts(): ReturnType<typeof factsOf>;
  planSteps(cards?: Cards): PlanViewStep[];
  cards(): Cards;
  values(names: readonly string[], options?: { includePrivate?: boolean }): Record<string, unknown>;
  isPrivateValue(name: string): boolean;
  working(): Working[];
  stopRun(runId: string, options?: { notify?: boolean }): Promise<void>;
  run(runId: string): RunRecord;
  inApp(run: RunRecord): boolean;
  workspaceOf(run: RunRecord): string;
};

// Where the coordinator reads each agent's workspace, read-only.
export const AGENTS_FOLDER = "agents";

// The one word the coordinator reads for each status.
export const STATUS_WORD: Record<RunRecord["status"], string> = {
  running: "running",
  paused: "paused",
  completed: "done",
  failed: "failed",
  cancelled: "stopped",
};

export const json = (value: unknown) => JSON.stringify(value, null, 1);
export const now = () => new Date().toISOString();
export const newId = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
export const refused = (content: string): ToolResult => ({ content, isError: true });

export function need<T>(value: T | undefined | null): T {
  if (value === undefined || value === null) throw new Error("not available for this run");
  return value;
}

// A material is its text, or a data: URL of its bytes when it is not text.
export async function materialBytes(content: string): Promise<string | Uint8Array> {
  if (!content.startsWith("data:")) return content;
  return new Uint8Array(await (await fetch(content)).arrayBuffer());
}

function isErrorCode(cause: unknown, code: string): boolean {
  return cause instanceof Error && "code" in cause && cause.code === code;
}

function isLexicallyInside(root: string, target: string): boolean {
  const rel = relative(resolve(root), resolve(target));
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);
}

async function ensureRealRoot(root: string): Promise<string> {
  const resolvedRoot = resolve(root);
  try {
    const info = await lstat(resolvedRoot);
    if (info.isSymbolicLink()) throw new Error(`Refusing symbolic link root ${root}`);
    if (!info.isDirectory()) throw new Error(`${root} is not a directory`);
  } catch (cause) {
    if (!isErrorCode(cause, "ENOENT")) throw cause;
    await mkdir(resolvedRoot, { recursive: true });
  }
  return realpath(resolvedRoot);
}

/** Ensures every directory segment of `relPath` under `root` exists without following symlinks. */
export async function safeMkdirInside(root: string, relPath: string): Promise<string> {
  if (relPath.includes("\0")) throw new Error(`${relPath} contains a NUL byte`);
  const resolvedRoot = resolve(root);
  const resolvedTarget = resolve(resolvedRoot, relPath);
  if (resolvedTarget !== resolvedRoot && !isLexicallyInside(resolvedRoot, resolvedTarget)) {
    throw new Error(`${relPath} is outside ${root}`);
  }
  const realRoot = await ensureRealRoot(resolvedRoot);
  if (resolvedTarget === resolvedRoot) return realRoot;
  const parts = relative(resolvedRoot, resolvedTarget).split(sep);
  let current = realRoot;
  for (const part of parts) {
    if (!part) continue;
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink()) throw new Error(`Refusing to follow symbolic link ${current}`);
      if (!info.isDirectory()) throw new Error(`Expected directory at ${current}`);
    } catch (cause) {
      if (!isErrorCode(cause, "ENOENT")) throw cause;
      try {
        await mkdir(current);
      } catch (mkdirCause) {
        if (!isErrorCode(mkdirCause, "EEXIST")) throw mkdirCause;
        const info = await lstat(current);
        if (info.isSymbolicLink()) throw new Error(`Refusing to follow symbolic link ${current}`);
        if (!info.isDirectory()) throw new Error(`Expected directory at ${current}`);
      }
    }
  }
  const realDir = await realpath(current);
  if (realDir !== realRoot && !isLexicallyInside(realRoot, realDir)) {
    throw new Error(`${relPath} resolves outside ${root}`);
  }
  return realDir;
}

/** Reads a regular file inside `root`, refusing symlinks and any path resolving outside `root`. */
export async function safeReadInside(root: string, relOrAbs: string): Promise<Uint8Array | undefined> {
  if (relOrAbs.includes("\0")) return undefined;
  const resolvedRoot = resolve(root);
  const resolvedTarget = resolve(resolvedRoot, relOrAbs);
  if (!isLexicallyInside(resolvedRoot, resolvedTarget)) return undefined;

  let realRoot: string;
  try {
    const rootInfo = await lstat(resolvedRoot);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) return undefined;
    realRoot = await realpath(resolvedRoot);
  } catch {
    return undefined;
  }

  const parts = relative(resolvedRoot, resolvedTarget).split(sep);
  let current = realRoot;
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i];
    if (!part) return undefined;
    current = join(current, part);
    let info;
    try {
      info = await lstat(current);
    } catch {
      return undefined;
    }
    if (info.isSymbolicLink()) return undefined;
    if (i < parts.length - 1 && !info.isDirectory()) return undefined;
    if (i === parts.length - 1 && !info.isFile()) return undefined;
  }

  let realTarget: string;
  try {
    realTarget = await realpath(current);
  } catch {
    return undefined;
  }
  if (!isLexicallyInside(realRoot, realTarget)) return undefined;

  let handle;
  try {
    handle = await open(realTarget, constants.O_RDONLY | constants.O_NOFOLLOW);
    const info = await handle.stat();
    if (!info.isFile()) return undefined;
    return new Uint8Array(await handle.readFile());
  } catch {
    return undefined;
  } finally {
    await handle?.close();
  }
}

/** Unlinks a file or symlink inside `root`, refusing to traverse symlinked parent directories. */
export async function safeRemoveInside(root: string, target: string): Promise<void> {
  if (target.includes("\0")) return;
  const resolvedRoot = resolve(root);
  const resolvedTarget = resolve(resolvedRoot, target);
  if (!isLexicallyInside(resolvedRoot, resolvedTarget)) return;

  let realRoot: string;
  try {
    const rootInfo = await lstat(resolvedRoot);
    if (rootInfo.isSymbolicLink() || !rootInfo.isDirectory()) return;
    realRoot = await realpath(resolvedRoot);
  } catch {
    return;
  }

  const parts = relative(resolvedRoot, resolvedTarget).split(sep);
  const leaf = parts.pop();
  if (!leaf) return;

  let current = realRoot;
  for (const part of parts) {
    if (!part) return;
    current = join(current, part);
    try {
      const info = await lstat(current);
      if (info.isSymbolicLink() || !info.isDirectory()) return;
    } catch {
      return;
    }
  }

  let realParent: string;
  try {
    realParent = await realpath(current);
  } catch {
    return;
  }
  if (realParent !== realRoot && !isLexicallyInside(realRoot, realParent)) return;

  const finalPath = join(realParent, leaf);
  if (!isLexicallyInside(realRoot, finalPath)) return;
  try {
    const info = await lstat(finalPath);
    if (info.isDirectory()) return;
    await unlink(finalPath);
  } catch (cause) {
    if (!isErrorCode(cause, "ENOENT")) throw cause;
  }
}

/** Writes a regular file inside `root`, refusing symlinks along parent directories or at `target`. */
export async function safeWriteInside(root: string, target: string, content: string | Uint8Array): Promise<void> {
  if (target.includes("\0")) throw new Error(`${target} contains a NUL byte`);
  const resolvedRoot = resolve(root);
  const resolvedTarget = resolve(resolvedRoot, target);
  if (!isLexicallyInside(resolvedRoot, resolvedTarget)) {
    throw new Error(`${target} is outside ${root}`);
  }

  const parts = relative(resolvedRoot, resolvedTarget).split(sep);
  const leaf = parts.pop();
  if (!leaf) throw new Error(`${target} is outside ${root}`);

  const parentDir = parts.length > 0 ? await safeMkdirInside(resolvedRoot, parts.join(sep)) : await ensureRealRoot(resolvedRoot);
  const finalPath = join(parentDir, leaf);

  try {
    const info = await lstat(finalPath);
    if (info.isSymbolicLink()) throw new Error(`Refusing to write through symbolic link ${finalPath}`);
    if (!info.isFile()) throw new Error(`Refusing to overwrite non-file ${finalPath}`);
  } catch (cause) {
    if (!isErrorCode(cause, "ENOENT")) throw cause;
  }

  const handle = await open(finalPath, constants.O_WRONLY | constants.O_CREAT | constants.O_TRUNC | constants.O_NOFOLLOW, 0o644);
  try {
    await handle.writeFile(content);
  } finally {
    await handle.close();
  }
}

export async function writeInside(root: string, path: string, data: string | Uint8Array) {
  await safeWriteInside(root, path, data);
}

// Writes text files under root; a path that leads outside it is skipped.
export async function writeBundle(root: string, files: Readonly<Record<string, string>>) {
  for (const [path, data] of Object.entries(files)) {
    if (path.includes("\0") || !isLexicallyInside(root, resolve(root, path))) continue;
    await safeWriteInside(root, path, data);
  }
}

/** Validates that named CLI array flags received arrays, returning an actionable example otherwise. */
export function checkArrayFlags(
  raw: Readonly<Record<string, unknown>>,
  specs: readonly { field: string; example: string; csv?: boolean }[],
): string | undefined {
  for (const { field, example, csv } of specs) {
    const value = raw[field];
    if (value === undefined || Array.isArray(value)) continue;
    if (csv && typeof value === "string") {
      const parts = value.split(",").map((part) => part.trim()).filter(Boolean);
      if (parts.length > 0) return `${field} must be a JSON array, for example: --${field} '${JSON.stringify(parts)}'`;
    }
    return `${field} must be a JSON array, for example: --${field} '${example}'`;
  }
  return undefined;
}
