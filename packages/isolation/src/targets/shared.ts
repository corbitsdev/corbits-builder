import { chmod, copyFile, cp, lstat, mkdir, readlink, realpath, rm, symlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import type { Subprocess } from "bun";
import { execCommand, stopProcess, type Target, type TargetOptions } from "../target.ts";

export const CONTAINER_WORKSPACE = "/workspace";
export const CONTAINER_BIN = "/builder-bin";
export const CONTAINER_CACHE = "/cache";
export const CONTAINER_MOUNTS = "/builder-mounts";
export const CONTAINER_HOME = "/tmp/builder-home";
export const DEFAULT_IMAGE = "oven/bun:1-alpine";
export const DOCKER_BRIDGE_HOST = "host.docker.internal";
export const APPLE_CONTAINER_BRIDGE_HOST = "host.containers.internal";
export const SMOLVM_BRIDGE_HOST = "host.containers.internal";
export const DEFAULT_HOST_URL = `http://${DOCKER_BRIDGE_HOST}:8100`;

export type ContainerMount = {
  host: string;
  container: string;
  readOnly: boolean;
};

export type ContainerTargetConfig = {
  image?: string;
  hostUrl?: string;
  bridgeHost?: string;
  runtime?: string;
  extraArgs?: readonly string[];
};

export type ContainerTarget = Target & {
  containerId: string;
  close(): Promise<void>;
};

const SHIM_SOURCE = join(import.meta.dir, "..", "shim.ts");
const SHIM_NAME = ".builder-shim.ts";

const isErrnoCode = (cause: unknown, code: string) =>
  typeof cause === "object" && cause !== null && "code" in cause && cause.code === code;

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

async function linkTarget(path: string): Promise<string | undefined> {
  try {
    return await readlink(path);
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT")) return undefined;
    throw cause;
  }
}

const WORKSPACE_LINK_ENTRIES = [".skills", ".inputs", "app"] as const;

const isInside = (root: string, candidate: string) =>
  candidate === root || candidate.startsWith(`${root}/`);

async function resolveExistingRealpath(path: string): Promise<string | undefined> {
  try {
    return await realpath(path);
  } catch (cause) {
    if (isErrnoCode(cause, "ENOENT")) return undefined;
    throw cause;
  }
}

function findMountForHost(mounts: readonly ContainerMount[], hostPath: string): ContainerMount | undefined {
  let best: ContainerMount | undefined;
  for (const mount of mounts) {
    if (!isInside(mount.host, hostPath)) continue;
    if (!best || mount.host.length > best.host.length) best = mount;
  }
  return best;
}

function containerPathForMount(mount: ContainerMount, hostPath: string): string {
  const rel = relative(mount.host, hostPath);
  return rel === "" ? mount.container : join(mount.container, rel);
}

export function resolveContainerHostUrl(
  options: TargetOptions,
  config: ContainerTargetConfig,
  defaultBridgeHost: string,
): string {
  if (config.hostUrl) return config.hostUrl;
  if (options.hostUrl) return options.hostUrl;
  if (options.hostPort !== undefined) {
    const bridgeHost = config.bridgeHost ?? defaultBridgeHost;
    return `http://${bridgeHost}:${String(options.hostPort)}`;
  }
  return DEFAULT_HOST_URL;
}

async function collectContainerMounts(options: TargetOptions, realWorkspace: string): Promise<ContainerMount[]> {
  const mounts: ContainerMount[] = [];
  const seenHosts = new Set<string>([realWorkspace]);
  for (const dir of options.writable ?? []) {
    await mkdir(dir, { recursive: true });
    const real = await realpath(dir);
    if (seenHosts.has(real) || isInside(realWorkspace, real)) continue;
    seenHosts.add(real);
    mounts.push({ host: real, container: `${CONTAINER_MOUNTS}/w${String(mounts.length)}`, readOnly: false });
  }
  for (const dir of options.readable ?? []) {
    const real = await resolveExistingRealpath(dir);
    if (!real || seenHosts.has(real) || isInside(realWorkspace, real)) continue;
    seenHosts.add(real);
    mounts.push({ host: real, container: `${CONTAINER_MOUNTS}/r${String(mounts.length)}`, readOnly: true });
  }
  return mounts;
}

async function rewriteWorkspaceLinks(
  workspace: string,
  realWorkspace: string,
  mounts: readonly ContainerMount[],
): Promise<void> {
  // Ensure .skills, .inputs, and app symlinks inside the workspace resolve inside the container
  // instead of dangling on host-relative paths, without ever mounting arbitrary host paths.
  for (const entry of WORKSPACE_LINK_ENTRIES) {
    const entryPath = join(workspace, entry);
    let stats;
    try {
      stats = await lstat(entryPath);
    } catch (cause) {
      if (isErrnoCode(cause, "ENOENT")) continue;
      throw cause;
    }
    if (!stats.isSymbolicLink()) continue;
    const target = await linkTarget(entryPath);
    if (target && isAbsolute(target)) {
      const normalized = resolve("/", target);
      if (mounts.some((mount) => isInside(mount.container, normalized))) continue;
    }
    const real = await resolveExistingRealpath(entryPath);
    if (!real) {
      await rm(entryPath, { force: true });
      continue;
    }
    if (isInside(realWorkspace, real)) continue;
    const mount = findMountForHost(mounts, real);
    if (!mount) {
      await rm(entryPath, { force: true });
      continue;
    }
    await rm(entryPath, { force: true });
    await symlink(containerPathForMount(mount, real), entryPath);
  }
}

export async function prepareContainerHost(options: TargetOptions): Promise<ContainerMount[]> {
  const { paths } = options;
  const socketDir = dirname(paths.socket);
  const cacheFolders = options.cacheDir ? [join(options.cacheDir, "bun"), join(options.cacheDir, "npm")] : [];
  for (const folder of [paths.workspace, paths.home, paths.state, paths.bin, socketDir, ...cacheFolders]) {
    await mkdir(folder, { recursive: true });
  }
  await chmod(socketDir, 0o700);
  const realWorkspace = await realpath(paths.workspace);
  const mounts = await collectContainerMounts(options, realWorkspace);
  await rewriteWorkspaceLinks(paths.workspace, realWorkspace, mounts);
  if (options.commands.length === 0) return mounts;
  await copyFile(SHIM_SOURCE, join(paths.bin, SHIM_NAME));
  for (const name of options.commands) {
    const target = join(paths.bin, name);
    await writeFile(
      target,
      `#!/bin/sh\nexec bun --no-env-file ${JSON.stringify(`${CONTAINER_BIN}/${SHIM_NAME}`)} ${JSON.stringify(name)} "$@"\n`,
    );
    await chmod(target, 0o755);
  }
  return mounts;
}

export function containerBaseEnv(options: TargetOptions, hostUrl: string): Record<string, string> {
  const hostToken = options.hostToken ?? options.token;
  return {
    HOME: CONTAINER_HOME,
    TMPDIR: CONTAINER_HOME,
    NO_COLOR: "1",
    PATH: `${CONTAINER_BIN}:${CONTAINER_HOME}/.local/bin:${CONTAINER_HOME}/.bun/bin:/usr/local/bin:/usr/bin:/bin`,
    ...(options.cacheDir
      ? {
          BUN_INSTALL_CACHE_DIR: `${CONTAINER_CACHE}/bun`,
          npm_config_cache: `${CONTAINER_CACHE}/npm`,
        }
      : {}),
    ...(options.commands.length > 0
      ? { BUILDER_HOST_URL: hostUrl, BUILDER_HOST_TOKEN: hostToken, BUILDER_TOKEN: hostToken }
      : {}),
  };
}

export async function runCli(argv: readonly string[]): Promise<{ code: number; stdout: string; stderr: string }> {
  const proc = Bun.spawn([...argv], { stdin: "ignore", stdout: "pipe", stderr: "pipe" });
  const [code, stdout, stderr] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return { code, stdout, stderr };
}

export async function assertCliOk(argv: readonly string[], action: string): Promise<string> {
  const result = await runCli(argv);
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim();
    throw new Error(`${action} failed (exit ${String(result.code)}): ${detail}`);
  }
  return result.stdout.trim();
}

export async function stopCli(argv: readonly string[], action: string): Promise<boolean> {
  const result = await runCli(argv);
  if (result.code !== 0) {
    const detail = (result.stderr || result.stdout).trim();
    const suffix = detail ? `: ${detail}` : "";
    process.stderr.write(`[isolation] warning: ${action} failed (exit ${String(result.code)})${suffix}\n`);
    return false;
  }
  return true;
}

export type ContainerRuntimeHooks = {
  containerId: string;
  mounts?: readonly ContainerMount[];
  spawnExec: (command: string, extraEnv?: Record<string, string>) => Subprocess<"ignore", "pipe", "pipe">;
  stopContainer: () => Promise<boolean>;
};

const longestFirst = (map: Map<string, string>) => [...map].sort(([a], [b]) => b.length - a.length);

function resolveContainerHostPath(
  path: string,
  from: string,
  workspace: string,
  mounts: readonly ContainerMount[],
  linkedHosts: Map<string, string>,
  inWorkspace: Map<string, string>,
): string {
  const containerBase = isInside(CONTAINER_WORKSPACE, from) ? from : CONTAINER_WORKSPACE;
  const at = resolve(containerBase, path);
  for (const mount of mounts) {
    if (isInside(mount.container, at)) return join(mount.host, relative(mount.container, at));
  }
  if (at === CONTAINER_WORKSPACE) return workspace;
  if (at.startsWith(`${CONTAINER_WORKSPACE}/`)) {
    const rel = at.slice(CONTAINER_WORKSPACE.length + 1);
    for (const [name, host] of longestFirst(linkedHosts)) {
      if (isInside(name, rel)) return join(host, relative(name, rel));
    }
    return join(workspace, rel);
  }
  const hostAt = resolve(from, path);
  for (const [host, name] of longestFirst(inWorkspace)) {
    if (isInside(host, hostAt)) return join(workspace, name, relative(host, hostAt));
  }
  return hostAt;
}

export async function buildContainerTarget(
  options: TargetOptions,
  hooks: ContainerRuntimeHooks,
): Promise<ContainerTarget> {
  const { paths } = options;
  const mounts = hooks.mounts ?? [];
  const realWorkspace = await realpath(paths.workspace);
  const inWorkspace = new Map<string, string>();
  const inHome = new Map<string, string>();
  const linkedHosts = new Map<string, string>();
  const register = async (into: Map<string, string>, host: string, name: string) => {
    const forms = [host];
    const real = await resolveExistingRealpath(host);
    if (real) forms.push(real);
    for (const form of forms) {
      if (!into.has(form)) into.set(form, name);
    }
  };
  await register(inWorkspace, paths.workspace, "");
  inWorkspace.set(CONTAINER_WORKSPACE, "");
  await register(inHome, paths.home, "~");
  inHome.set(CONTAINER_HOME, "~");

  let closed = false;
  return {
    paths,
    containerId: hooks.containerId,
    async link(name, host) {
      const at = join(paths.workspace, name);
      const realHost = (await resolveExistingRealpath(host)) ?? host;
      await mkdir(dirname(at), { recursive: true });
      const mount = findMountForHost(mounts, realHost);
      if (isInside(realWorkspace, realHost)) {
        const to = relative(dirname(at), realHost);
        if ((await linkTarget(at)) !== to) {
          await rm(at, { recursive: true, force: true });
          await symlink(to, at);
        }
      } else if (mount) {
        const containerTarget = containerPathForMount(mount, realHost);
        if ((await linkTarget(at)) !== containerTarget) {
          await rm(at, { recursive: true, force: true });
          await symlink(containerTarget, at);
        }
        inWorkspace.set(containerTarget, name);
      } else {
        await rm(at, { recursive: true, force: true });
        await cp(realHost, at, { recursive: true });
      }
      linkedHosts.set(name, realHost);
      await register(inWorkspace, host, name);
    },
    hostPath: (path, from) =>
      resolveContainerHostPath(path, from, paths.workspace, mounts, linkedHosts, inWorkspace),
    modelText(text) {
      let shown = text;
      for (const [host, name] of [...longestFirst(inWorkspace), ...longestFirst(inHome)]) {
        shown = shown.replace(new RegExp(`${escapeRegExp(host)}(?:/|(?![\\w-]|\\.[\\w-]))`, "g"), (match) =>
          match.endsWith("/") ? (name === "" ? "" : `${name}/`) : name || ".",
        );
      }
      return shown;
    },
    start: hooks.spawnExec,
    stop: stopProcess,
    exec: (command, execOptions) => execCommand(hooks.spawnExec, paths.home, command, execOptions),
    async close() {
      if (closed) return;
      const stopped = await hooks.stopContainer();
      if (stopped) closed = true;
    },
  };
}
