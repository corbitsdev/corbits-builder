import { existsSync } from "node:fs";
import { join } from "node:path";

/**
 * The shell a sandboxed command runs in on Windows. Models write POSIX shell, so the real thing is
 * preferred: Git Bash (the most complete) or BusyBox. Bun's own shell and Windows PowerShell are
 * fallbacks that need rewriting layers and still miss much of POSIX (loops, `test`, sed, awk, ...).
 */
export type WindowsShellKind = "gitbash" | "busybox" | "bun" | "powershell";

export interface WindowsShell {
  kind: WindowsShellKind;
  /** What to run; the command is appended after `args`. */
  exe: string;
  args: string[];
  /** Why this is not the preferred shell, to show to whoever runs Builder. */
  warning?: string;
}

interface Lookup {
  env: Readonly<Record<string, string | undefined>>;
  exists: (path: string) => boolean;
  /** The running Bun, which is the Bun shell's executable. */
  bun: string;
}

const PREFERENCE: readonly WindowsShellKind[] = [
  "gitbash",
  "busybox",
  "bun",
  "powershell",
];

// The sandbox user cannot read the person's profile, so a shell installed there (a per-user Git, a
// BusyBox on the PATH in Downloads) would not start. Only machine-wide locations are searched.
function gitBashPath({ env, exists }: Lookup): string | undefined {
  const override = env["BUILDER_GIT_BASH"];
  if (override) return exists(override) ? override : undefined;
  const roots = [
    env["ProgramFiles"],
    env["ProgramW6432"],
    env["ProgramFiles(x86)"],
  ];
  for (const root of roots) {
    if (!root) continue;
    const candidate = join(root, "Git", "bin", "bash.exe");
    if (exists(candidate)) return candidate;
  }
  return undefined;
}

function busyBoxPath({ env, exists }: Lookup): string | undefined {
  const override = env["BUILDER_BUSYBOX"];
  if (override) return exists(override) ? override : undefined;
  for (const root of [env["ProgramFiles"], env["ProgramData"]]) {
    if (!root) continue;
    for (const name of ["busybox64.exe", "busybox.exe"]) {
      const candidate = join(root, "BusyBox", name);
      if (exists(candidate)) return candidate;
    }
  }
  return undefined;
}

function resolve(
  kind: WindowsShellKind,
  lookup: Lookup,
): WindowsShell | undefined {
  if (kind === "gitbash") {
    const exe = gitBashPath(lookup);
    return exe ? { kind, exe, args: ["-c"] } : undefined;
  }
  if (kind === "busybox") {
    const exe = busyBoxPath(lookup);
    return exe ? { kind, exe, args: ["sh", "-c"] } : undefined;
  }
  if (kind === "bun") return { kind, exe: lookup.bun, args: ["exec"] };
  return { kind, exe: "powershell", args: [] };
}

const NAMES: Record<WindowsShellKind, string> = {
  gitbash: "Git Bash",
  busybox: "BusyBox",
  bun: "Bun's shell",
  powershell: "Windows PowerShell",
};

/**
 * Picks the shell: BUILDER_WINDOWS_SHELL (gitbash, busybox, bun or powershell) when set and found,
 * otherwise the first of Git Bash, BusyBox, Bun's shell and PowerShell that exists. Anything past
 * the first choice carries a warning saying what was missing.
 */
export function chooseWindowsShell(lookup: Partial<Lookup> = {}): WindowsShell {
  const full: Lookup = {
    env: lookup.env ?? process.env,
    exists: lookup.exists ?? existsSync,
    bun: lookup.bun ?? process.execPath,
  };
  const requested = full.env["BUILDER_WINDOWS_SHELL"]?.toLowerCase();
  const asked = PREFERENCE.find((kind) => kind === requested);
  const problems: string[] = [];
  if (requested && requested !== "auto" && !asked)
    problems.push(
      `BUILDER_WINDOWS_SHELL=${requested} is not one of ${PREFERENCE.join(", ")}`,
    );
  if (asked) {
    const found = resolve(asked, full);
    if (found) return found;
    problems.push(`${NAMES[asked]} was requested but was not found`);
  }
  for (const kind of PREFERENCE) {
    const found = resolve(kind, full);
    if (!found) {
      if (kind !== asked) problems.push(`${NAMES[kind]} was not found`);
      continue;
    }
    if (kind === "gitbash" || kind === "busybox")
      return problems.length > 0
        ? { ...found, warning: `${problems.join("; ")}; using ${NAMES[kind]}.` }
        : found;
    return {
      ...found,
      warning: `${problems.join("; ")}; using ${NAMES[kind]}, so some Unix commands in the agent's shell may not work. Install Git for Windows (machine-wide) for the full shell.`,
    };
  }
  throw new Error("No Windows shell is available");
}
