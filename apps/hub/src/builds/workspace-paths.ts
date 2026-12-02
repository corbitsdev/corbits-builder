import { stat } from "node:fs/promises";
import { isAbsolute, join, relative, resolve } from "node:path";
import { getLogger } from "@intx/log";
import { hasCode } from "@intx/types/has-code";
import type { ToolCall, ToolResult } from "@intx/types/runtime";
import { WorkflowHttpError } from "@corbits-builder/plugin/http-json";
import { INPUTS_DIRECTORY } from "../config/inputs.ts";
import { requestErrorMetadata } from "../request-error.ts";
import type { AppRepository } from "./app-repository.ts";
import type { CheckDetail } from "@corbits-builder/schemas/check-detail";

const log = getLogger(["corbits-builder", "hub", "sidecar-coding-tools"]);

const WORKSPACE_ROOT = "/workspace";
const OUTSIDE_APP = /(^|\/)\.scratch\/|\.(test|spec)\.[cm]?[jt]sx?$/;

export const CHECKS_FILE = "CHECKS.txt";
export const CHECKS_FIXED = `refused: ${CHECKS_FILE} is read-only in a change, because its commands are the project's checks and the change must pass them as they are.`;
export const FINISH_CHECK = "check-stack";

const CHECK_VERDICT = /^check (?:passed|failed):/m;
const CHECK_PASSED = /^check passed: every command in CHECKS\.txt succeeded/m;
const SHELL_TIMED_OUT = /^command timed out after \d+ms: /;

export async function pathExists(path: string) {
  try {
    await stat(path);
    return true;
  } catch (error) {
    if (hasCode(error) && error.code === "ENOENT") return false;
    throw error;
  }
}

// Suggests the likely relative workspace path when a model sends a refused absolute path.
export async function meant(workspace: string, path: string): Promise<string> {
  const tail = /\/workspace(?:\/(.*))?$/.exec(path);
  const stripped = path.replace(/^\/+/, "");
  let fromTail: string | undefined;
  if (tail) fromTail = tail[1] ?? ".";
  const candidates = [fromTail, stripped, `.${stripped}`];
  for (const candidate of candidates) {
    if (candidate === undefined) continue;
    const exists = await stat(resolve(workspace, candidate)).then(
      () => true,
      () => false,
    );
    if (exists) return `use the relative path ${candidate}`;
  }
  return "a path relative to the workspace always works";
}

// Rewrites /workspace/... paths onto the real workspace directory.
export function workspacePath(workspace: string, path: string): string {
  if (path === WORKSPACE_ROOT || path.startsWith(`${WORKSPACE_ROOT}/`)) {
    return join(workspace, path.slice(WORKSPACE_ROOT.length));
  }
  return path;
}

export function outsideWorkspace(workspace: string, path: string): boolean {
  return isAbsolute(path) && relative(workspace, path).startsWith("..");
}

// Whether the running app loads a workspace file, so a package installed for it restarts the app.
export function loadedByApp(workspace: string, path: string): boolean {
  return !OUTSIDE_APP.test(relative(workspace, resolve(workspace, path)));
}

// Maps bare design paths (DESIGN.md, designs/...) into .builder so writes stay contained.
export function designPath(raw: string): string {
  const clean = raw.replace(/^\.\/+/, "");
  if (
    clean === "DESIGN.md" ||
    clean === "designs" ||
    clean.startsWith("designs/")
  ) {
    return `.builder/${clean}`;
  }
  return raw;
}

// run_shell reports a failed command as its output headed by its exit code.
export function toolSucceeded(result: ToolResult): boolean {
  return !result.isError && !String(result.content).startsWith("exit code ");
}

// run_shell kills a command at its own time limit and reports it as an error result: nothing is
// thrown and no signal aborts, yet the command's files may be half-written. A command's own output
// is never an error result, so one that prints these words is not taken for it.
export function shellTimedOut(result: ToolResult): boolean {
  return (
    result.isError === true && SHELL_TIMED_OUT.test(String(result.content))
  );
}

export function filingFailure(error: unknown): string {
  if (error instanceof WorkflowHttpError) return error.message;
  if (error instanceof Error) return `${error.name}: ${error.message}`;
  return String(error);
}

// Files a passing app only after its push reaches the project's app repository.
export async function fileCheckedApp(
  repository: Pick<AppRepository, "versionChecked"> | undefined,
  file: () => Promise<number>,
  signal: AbortSignal,
): Promise<string> {
  const unsaved = await repository?.versionChecked(signal);
  if (unsaved) {
    let tail = "The next passing check files it.";
    if (unsaved.stopped) {
      tail =
        "Versioning has stopped for this run, so later checks are not filed either.";
    }
    return `The app was not filed: it did not reach the project's app repository (${unsaved.failure}). ${tail}`;
  }
  try {
    return `The app is filed as version ${await file()}.`;
  } catch (error) {
    const reason = filingFailure(error);
    log.error("Filing the app failed: {reason}", {
      reason,
      ...requestErrorMetadata(error),
    });
    return `The app was not filed: ${reason}.`;
  }
}

// Extracts a finish-check verdict from check-stack output; other commands return undefined.
export function appCheckDetail(
  call: ToolCall,
  result: ToolResult,
): CheckDetail | undefined {
  const command = call.arguments["command"];
  if (
    call.name !== "run_shell" ||
    typeof command !== "string" ||
    !command.includes(FINISH_CHECK)
  ) {
    return undefined;
  }
  const output = String(result.content);
  if (!CHECK_VERDICT.test(output)) return undefined;
  return { checkPassed: toolSucceeded(result) && CHECK_PASSED.test(output) };
}

// Returns workspace paths the coder reads but never writes (CHECKS.txt is locked on change runs).
export async function appReadOnly(
  workspace: string,
  firstBuild: boolean,
): Promise<string[]> {
  const paths = [".builder", INPUTS_DIRECTORY];
  if (!firstBuild && (await Bun.file(join(workspace, CHECKS_FILE)).exists())) {
    paths.push(CHECKS_FILE);
  }
  return paths;
}
