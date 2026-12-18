import {
  checkWindowsDependenciesAsync,
  installWindowsSandboxAsync,
  resolveSrtWin,
  VENDORED_SRT_WIN_EXE,
} from "@anthropic-ai/sandbox-runtime";

/**
 * Windows sandboxing runs commands as a dedicated low-privilege user behind a firewall filter. Both
 * are created once per machine by srt-win, which asks for administrator approval (one UAC prompt).
 */

/** The srt-win binary that ships with the sandbox runtime. Windows needs it named explicitly. */
export const windowsSrtWin = { path: VENDORED_SRT_WIN_EXE } as const;

/** The shell commands run in. PowerShell ships with every Windows, so nothing else is installed. */
export const WINDOWS_SHELL = "powershell";

let ready: Promise<void> | undefined;

/**
 * Makes sure the machine's sandbox user and firewall filter exist, installing them the first time
 * (which shows the UAC prompt). Safe to call for every command: it checks once per process, and a
 * failed or declined install is tried again on the next call.
 *
 * @param allowLoopback must match the sandbox settings' `network.allowLocalBinding`
 */
export function ensureWindowsSandbox(allowLoopback: boolean): Promise<void> {
  ready ??= prepare(allowLoopback).catch((cause: unknown) => {
    ready = undefined;
    throw cause;
  });
  return ready;
}

async function prepare(allowLoopback: boolean): Promise<void> {
  const options = { srtWin: resolveSrtWin(windowsSrtWin), allowLoopback };
  const before = await checkWindowsDependenciesAsync(options);
  if (before.errors.length === 0) return;
  const installed = await installWindowsSandboxAsync({
    ...options,
    force: before.reinstallRequired !== undefined,
  });
  if ("cancelled" in installed && installed.cancelled === true) {
    throw new Error(
      "Builder's Windows sandbox needs your approval to finish setting up. Open Builder again and accept the Windows prompt.",
    );
  }
  const after = await checkWindowsDependenciesAsync(options);
  if (after.errors.length > 0) {
    throw new Error(
      `Windows sandbox setup did not complete: ${after.errors.join("; ")}`,
    );
  }
}

/** A PowerShell single-quoted string, so a value can never end the quotes or expand. */
const quote = (value: string) => `'${value.replaceAll("'", "''")}'`;

// The sandboxed command starts with the sandbox user's own environment plus only what is passed in,
// so Builder's variables reach it as assignments in front of the command.
const FORWARDED = /^(BUILDER_|BUN_|npm_config_|HOME$|NO_COLOR$)/;

/** `command` behind PowerShell assignments for the variables Builder set for this target. */
export function withWindowsEnvironment(
  command: string,
  env: Readonly<Record<string, string | undefined>>,
): string {
  const assignments = Object.entries(env)
    .filter(
      (entry): entry is [string, string] =>
        FORWARDED.test(entry[0]) && entry[1] !== undefined,
    )
    .map(([name, value]) => `$env:${name}=${quote(value)}`);
  return [...assignments, command].join("; ");
}
