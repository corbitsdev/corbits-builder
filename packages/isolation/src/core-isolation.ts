import { dirname, join } from "node:path";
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
import {
  prepareSandboxRunner,
  sandboxCommand,
  sandboxRunner,
  type RunnerFiles,
  type RunnerLaunch,
} from "./target.ts";
import { isContainerIsolation, type IsolationMode } from "./targets/index.ts";
import { DEFAULT_IMAGE } from "./targets/shared.ts";

export { SANDBOX_RUNNER_PATH, runSandboxRunner } from "./sandbox-runner.ts";
export type { Tool } from "@corbits-experimental/core-adapter-kit";

const DEFAULT_HELLO_TIMEOUT_MS = 15_000;
const DEFAULT_STOP_GRACE_MS = 5_000;

export type SandboxLauncher = (spec: SidecarSpec) => SidecarProcess;

export interface SpawnSandboxOptions {
  cwd?: string;
  /** The runner's whole environment; defaults to PATH and NO_COLOR alone. */
  env?: Record<string, string>;
}

export interface SandboxIsolationOptions {
  /** Custom launcher callback for Seatbelt, Apple Container, SmolVM, Docker, or subprocess execution. */
  launch?: SandboxLauncher;
  /** Sandbox backend used by the default launcher. Defaults to "subprocess". */
  mode?: IsolationMode | "subprocess";
  /**
   * Seatbelt sandbox settings JSON file path when mode is "seatbelt". Its folder must be one
   * sandboxed commands cannot write: the runner starts there and keeps its HOME and TMPDIR there.
   */
  sandboxSettingsPath?: string;
  /** Container image override when mode is "docker", "apple-container", or "smolvm". */
  containerImage?: string;
  /** Container runtime binary override (defaults to "docker", "container", or "smolvm"). */
  containerRuntime?: string;
  /** Extra CLI flags passed before the image when launching a container runner. */
  containerExtraArgs?: readonly string[];
  /** Working directory for spawned runner processes; under Seatbelt, the folder commands start in. */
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

function shellQuote(arg: string): string {
  return `'${arg.replaceAll("'", "'\\''")}'`;
}

function containerBinary(mode: IsolationMode, override?: string): string {
  if (override) return override;
  if (mode === "apple-container") return "container";
  return mode;
}

/** Spawns a runner process with piped stdin/stdout for the isolation control channel. */
export function spawnSandboxProcess(
  argv: readonly string[],
  options: SpawnSandboxOptions = {},
): SidecarProcess {
  const child = Bun.spawn([...argv], {
    cwd: options.cwd,
    env: readEnvMap(options) ?? minimalRunnerEnv(),
    stdin: "pipe",
    stdout: "pipe",
    stderr: "pipe",
    detached: true,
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

function toolArgsOf(options: SandboxIsolationOptions): string[] {
  if (options.toolModule) return ["--tools-module", options.toolModule];
  if (options.tools && options.tools.length > 0)
    return ["--tools-inline", encodeInlineTools(options.tools)];
  return [];
}

function baseCommandOf(
  spec: SidecarSpec,
  options: SandboxIsolationOptions,
): string[] {
  const runnerPath = options.runnerPath ?? SANDBOX_RUNNER_PATH;
  return spec.command && spec.command.length > 0
    ? [...spec.command]
    : [process.execPath, "--no-env-file", runnerPath, ...toolArgsOf(options)];
}

const seatbeltRunnerFiles = (settingsPath: string): RunnerFiles => ({
  settings: settingsPath,
  config: join(dirname(settingsPath), "bunfig.toml"),
  state: dirname(settingsPath),
});

/** How the Seatbelt runner starts, or undefined under any other backend. */
function seatbeltLaunch(
  spec: SidecarSpec,
  options: SandboxIsolationOptions,
): { files: RunnerFiles; launch: RunnerLaunch } | undefined {
  const mode = options.mode ?? "subprocess";
  if (mode !== "seatbelt" && !(mode === "auto" && options.sandboxSettingsPath))
    return undefined;
  if (!options.sandboxSettingsPath) {
    throw new Error("Seatbelt isolation mode requires sandboxSettingsPath");
  }
  if (!options.cwd) {
    throw new Error("Seatbelt isolation mode requires cwd");
  }
  const command = sandboxCommand(
    baseCommandOf(spec, options).map(shellQuote).join(" "),
    [],
    minimalRunnerEnv(readEnvMap(spec)),
    options.cwd,
  );
  const files = seatbeltRunnerFiles(options.sandboxSettingsPath);
  return { files, launch: sandboxRunner(files, command, options.cwd) };
}

/** Builds the command argv for launching the sandboxed runner under the selected backend. */
export function buildRunnerArgv(
  spec: SidecarSpec,
  options: SandboxIsolationOptions = {},
): string[] {
  const runnerPath = options.runnerPath ?? SANDBOX_RUNNER_PATH;
  const toolArgs = toolArgsOf(options);
  const baseCommand = baseCommandOf(spec, options);

  const mode = options.mode ?? "subprocess";
  if (mode === "subprocess") {
    return baseCommand;
  }

  if (isContainerIsolation(mode)) {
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

  return seatbeltLaunch(spec, options)?.launch.argv ?? baseCommand;
}

/**
 * Creates a Core Isolation port backed by a sandboxed runner process.
 * Supports custom launchers as well as Seatbelt, Apple Container, SmolVM, Docker,
 * and direct subprocess execution.
 */
export function createSandboxIsolation(
  options: SandboxIsolationOptions = {},
): Isolation & AsyncDisposable {
  const launch: SandboxLauncher =
    options.launch ??
    ((spec) => {
      const seatbelt = seatbeltLaunch(spec, options);
      if (!seatbelt)
        return spawnSandboxProcess(buildRunnerArgv(spec, options), {
          cwd: options.cwd,
          env: minimalRunnerEnv(readEnvMap(spec)),
        });
      // The caller's variables reach the runner's command inside the sandbox, never the runner.
      prepareSandboxRunner(seatbelt.files);
      return spawnSandboxProcess(seatbelt.launch.argv, {
        cwd: seatbelt.launch.cwd,
        env: seatbelt.launch.environment,
      });
    });

  return createIsolationFromLauncher({
    launch,
    helloTimeoutMs: options.helloTimeoutMs ?? DEFAULT_HELLO_TIMEOUT_MS,
    stopGraceMs: options.stopGraceMs ?? DEFAULT_STOP_GRACE_MS,
  });
}
