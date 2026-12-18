import { dirname } from "node:path";
import {
  createIsolationFromLauncher,
  type SidecarProcess,
  type Tool,
} from "@corbits-experimental/core-adapter-kit";
import type {
  Isolation,
  SidecarSpec,
} from "@corbits-experimental/core-protocol";
import { encodeInlineTools, SANDBOX_RUNNER_PATH } from "./sandbox-runner.ts";
import type { IsolationMode } from "./targets/index.ts";
import { DEFAULT_IMAGE } from "./targets/shared.ts";

export { SANDBOX_RUNNER_PATH, runSandboxRunner } from "./sandbox-runner.ts";
export type { Tool } from "@corbits-experimental/core-adapter-kit";

const DEFAULT_HELLO_TIMEOUT_MS = 15_000;
const DEFAULT_STOP_GRACE_MS = 5_000;

export type SandboxLauncher = (spec: SidecarSpec) => SidecarProcess;

export interface SpawnSandboxOptions {
  cwd?: string;
  env?: Record<string, string>;
}

type ContainerMode = Exclude<IsolationMode, "auto" | "seatbelt">;

export interface SandboxIsolationOptions {
  /** Custom launcher callback for Apple Container, SmolVM, Docker, or subprocess execution. */
  launch?: SandboxLauncher;
  /** Sandbox backend used by the default launcher. Defaults to "subprocess". */
  mode?: ContainerMode | "subprocess";
  /** Container image override when mode is "docker", "apple-container", or "smolvm". */
  containerImage?: string;
  /** Container runtime binary override (defaults to "docker", "container", or "smolvm"). */
  containerRuntime?: string;
  /** Extra CLI flags passed before the image when launching a container runner. */
  containerExtraArgs?: readonly string[];
  /** Working directory for spawned runner processes. */
  cwd?: string;
  /** Path to a module exporting `tools` (or default `Tool[]`) loaded by the runner. */
  toolModule?: string;
  /** Self-contained tools served inside the runner process. */
  tools?: readonly Tool[];
  /** Runner entrypoint script path. Defaults to `SANDBOX_RUNNER_PATH`. */
  runnerPath?: string;
  /** Maximum time in milliseconds to wait for the runner key handshake. Defaults to 15000. */
  helloTimeoutMs?: number;
  /** Grace period in milliseconds before forcefully terminating a runner on stop. Defaults to 5000. */
  stopGraceMs?: number;
}

function readEnvMap(source: object): Record<string, string> | undefined {
  const value: unknown = Reflect.get(source, "env");
  if (typeof value !== "object" || value === null) return undefined;
  return value as Record<string, string>;
}

function minimalRunnerEnv(
  extra?: Record<string, string>,
): Record<string, string> {
  const bunDirectory = dirname(process.execPath);
  return {
    PATH: `${bunDirectory}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin`,
    NO_COLOR: "1",
    ...extra,
  };
}

function containerBinary(mode: ContainerMode, override?: string): string {
  if (override) return override;
  if (mode === "apple-container") return "container";
  return mode;
}

/** Spawns a runner process with piped stdin/stdout for the isolation control channel. */
export function spawnSandboxProcess(
  argv: readonly string[],
  options: SpawnSandboxOptions = {},
): SidecarProcess {
  const extraEnv = readEnvMap(options);
  const child = Bun.spawn([...argv], {
    cwd: options.cwd,
    env: minimalRunnerEnv(extraEnv),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    detached: true,
    windowsHide: true,
  });
  return {
    stdin: child.stdin,
    stdout: child.stdout,
    exited: child.exited,
    async terminate() {
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
      await child.exited;
    },
  };
}

/** Builds the command argv for launching the sandboxed runner under the selected backend. */
export function buildRunnerArgv(
  spec: SidecarSpec,
  options: SandboxIsolationOptions = {},
): string[] {
  const runnerPath = options.runnerPath ?? SANDBOX_RUNNER_PATH;
  const toolArgs: string[] = [];
  if (options.toolModule) {
    toolArgs.push("--tools-module", options.toolModule);
  } else if (options.tools && options.tools.length > 0) {
    toolArgs.push("--tools-inline", encodeInlineTools(options.tools));
  }

  const baseCommand =
    spec.command && spec.command.length > 0
      ? [...spec.command]
      : [process.execPath, "--no-env-file", runnerPath, ...toolArgs];

  const mode = options.mode ?? "subprocess";
  if (mode === "subprocess") {
    return baseCommand;
  }

  const runtime = containerBinary(mode, options.containerRuntime);
  const image = spec.image ?? options.containerImage ?? DEFAULT_IMAGE;
  const specEnv = readEnvMap(spec);
  const envFlag = mode === "smolvm" ? "--env" : "-e";
  const envFlags: string[] = [];
  if (specEnv) {
    for (const [key, value] of Object.entries(specEnv)) {
      envFlags.push(envFlag, `${key}=${value}`);
    }
  }
  const containerCommand =
    spec.command && spec.command.length > 0
      ? [...spec.command]
      : ["bun", "--no-env-file", runnerPath, ...toolArgs];
  if (mode === "smolvm") {
    return [
      runtime,
      "machine",
      "run",
      "--image",
      image,
      "--block-private",
      "-i",
      ...(options.containerExtraArgs ?? []),
      ...envFlags,
      "--",
      ...containerCommand,
    ];
  }
  if (mode === "apple-container") {
    return [
      runtime,
      "run",
      "--rm",
      "--init",
      "--cap-drop",
      "ALL",
      "-i",
      ...(options.containerExtraArgs ?? []),
      ...envFlags,
      image,
      ...containerCommand,
    ];
  }
  return [
    runtime,
    "run",
    "--rm",
    "--init",
    "--cap-drop=ALL",
    "--security-opt=no-new-privileges",
    "-i",
    ...(options.containerExtraArgs ?? []),
    ...envFlags,
    image,
    ...containerCommand,
  ];
}

/**
 * Creates a Core Isolation port backed by a sandboxed runner process.
 * Supports custom launchers as well as Apple Container, SmolVM, Docker,
 * and direct subprocess execution.
 */
export function createSandboxIsolation(
  options: SandboxIsolationOptions = {},
): Isolation & AsyncDisposable {
  const launch: SandboxLauncher =
    options.launch ??
    ((spec) =>
      spawnSandboxProcess(buildRunnerArgv(spec, options), {
        cwd: options.cwd,
        env: readEnvMap(spec),
      }));

  return createIsolationFromLauncher({
    launch,
    helloTimeoutMs: options.helloTimeoutMs ?? DEFAULT_HELLO_TIMEOUT_MS,
    stopGraceMs: options.stopGraceMs ?? DEFAULT_STOP_GRACE_MS,
  });
}
