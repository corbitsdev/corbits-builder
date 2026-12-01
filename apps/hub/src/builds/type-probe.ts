import { access } from "node:fs/promises";
import { dirname, join, relative, resolve } from "node:path";
import type { ToolRunner } from "@intx/types/runtime";

// Warm, the starter's client checks in about half a second and cold in under two.
const PROBE_TIMEOUT_MS = 15_000;
const SHOWN_ERRORS = 5;
const TYPE_ERROR = /(^|: )error TS\d+: /;
const quote = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;

const exists = (path: string) =>
  // oxlint-disable-next-line promise/prefer-await-to-then
  access(path).then(
    () => true,
    () => false,
  );

/**
 * Resolves the package directory (relative to workspace) whose tsconfig.json covers a written
 * TypeScript file, or undefined when the file is not TypeScript, leaves the workspace, or has no
 * nested package tsconfig.json.
 */
async function typeProbeProject(
  workspace: string,
  path: string,
): Promise<string | undefined> {
  const file = resolve(workspace, path);
  if (!/\.(m|c)?tsx?$/.test(file) || relative(workspace, file).startsWith(".."))
    return undefined;
  let directory = dirname(file);
  while (!(await exists(join(directory, "tsconfig.json")))) {
    if (directory === workspace || directory === dirname(directory))
      return undefined;
    directory = dirname(directory);
  }
  const project = relative(workspace, directory);
  return project || undefined;
}

async function probeProject(
  executor: ToolRunner,
  project: string,
  callId: string,
  signal: AbortSignal,
): Promise<string> {
  const result = await executor.run(
    {
      id: `${callId}-types`,
      name: "run_shell",
      arguments: {
        command: `bun run tsc -p ${quote(project)} --noEmit --pretty false --incremental --tsBuildInfoFile "$HOME"/${quote(`.type-probe/${project.replaceAll("/", "-")}.tsbuildinfo`)}`,
        timeout: PROBE_TIMEOUT_MS,
      },
    },
    signal,
  );
  if (result.isError || typeof result.content !== "string") return "";
  const errors = result.content
    .split("\n")
    .filter((line) => TYPE_ERROR.test(line));
  if (!errors.length)
    return result.content.startsWith("exit code ")
      ? ""
      : `tsc -p ${project}: no type errors.`;
  const more =
    errors.length > SHOWN_ERRORS
      ? `\n- and ${errors.length - SHOWN_ERRORS} more`
      : "";
  return `tsc -p ${project}: ${errors.length} type error${errors.length === 1 ? "" : "s"}\n${errors
    .slice(0, SHOWN_ERRORS)
    .map((error) => `- ${error.slice(0, 300)}`)
    .join("\n")}${more}`;
}

/**
 * Typechecks each distinct package touched by a batch of written files once, in order, and joins
 * any non-empty reports. Incremental state is kept in the sandbox's HOME so later probes recheck
 * only what changed.
 */
export async function typeProbeBatch(
  executor: ToolRunner,
  workspace: string,
  paths: readonly string[],
  callId: string,
  signal: AbortSignal,
): Promise<string> {
  const projects = new Set<string>();
  for (const path of paths) {
    const project = await typeProbeProject(workspace, path);
    if (project !== undefined) projects.add(project);
  }
  if (projects.size === 0) return "";
  const reports: string[] = [];
  let index = 0;
  for (const project of projects) {
    const id = projects.size === 1 ? callId : `${callId}-${index}`;
    index += 1;
    const report = await probeProject(executor, project, id, signal);
    if (report) reports.push(report);
  }
  return reports.join("\n");
}

/**
 * Typechecks the package a written TypeScript file belongs to and describes its first errors, or
 * returns "" when the file is not TypeScript, has no package tsconfig or the check did not finish.
 */
export async function typeProbe(
  executor: ToolRunner,
  workspace: string,
  path: string,
  callId: string,
  signal: AbortSignal,
) {
  return typeProbeBatch(executor, workspace, [path], callId, signal);
}

/**
 * Coordinates concurrent write_file/edit_file calls from one model turn so tsc runs once after
 * every write in the batch finishes, rather than once per file while later writes are still queued.
 */
export function createTypeProbeBatcher() {
  let active = 0;
  const paths: string[] = [];
  return {
    /** Called synchronously when a write/edit call starts. */
    enter() {
      active += 1;
    },
    /**
     * Called once a write/edit call finishes writing (and any import installs). Returns the
     * accumulated batch paths only for the last active write to leave; returns undefined while
     * other writes in the batch are still in flight.
     */
    leave(path?: string): string[] | undefined {
      if (path !== undefined) paths.push(path);
      active = Math.max(0, active - 1);
      if (active > 0) return undefined;
      return paths.length > 0 ? paths.splice(0, paths.length) : undefined;
    },
    /**
     * Called from finally when a write throws so active decrements without discarding paths that
     * earlier concurrent writes already queued; the next tool call drains and probes them.
     */
    abort() {
      active = Math.max(0, active - 1);
    },
    /** Drains any unprobed paths left behind by a thrown write once no writes are active. */
    drain(): string[] | undefined {
      if (active > 0 || paths.length === 0) return undefined;
      return paths.splice(0, paths.length);
    },
  };
}
