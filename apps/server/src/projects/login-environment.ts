import { homedir, userInfo } from "node:os";
import type { LoginEnvironment } from "@corbits-builder/isolation/target";
import { readEnv } from "../db/environment.ts";

const KEPT = ["HOME", "PATH", "USER", "LOGNAME", "LANG"] as const;
const BEGIN = "--- builder login environment ---";
const END = "--- end of builder login environment ---";
// An rc file that waits for input or a slow network share must not hold up the coder's first command.
const TIMEOUT_MS = 5_000;
const FALLBACK_PATH =
  "/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin";
const FALLBACK_LANG = "en_US.UTF-8";
// What Bun's userInfo() answers when the server was started without USER.
const UNKNOWN_USER = "unknown";

const printed = (text: string): Map<string, string> => {
  const found = new Map<string, string>();
  const from = text.lastIndexOf(`${BEGIN}\n`);
  const to = text.indexOf(`${END}\n`, from);
  if (from === -1 || to === -1) return found;
  for (const line of text.slice(from + BEGIN.length + 1, to).split("\n")) {
    const at = line.indexOf("=");
    if (at > 0) found.set(line.slice(0, at), line.slice(at + 1));
  }
  return found;
};

async function run(
  shell: string,
  environment: Record<string, string>,
  cwd: string,
  timeoutMs: number,
): Promise<string> {
  const child = Bun.spawn(
    [
      shell,
      "-ilc",
      `/usr/bin/printf '%s\\n' '${BEGIN}'; /usr/bin/env; /usr/bin/printf '%s\\n' '${END}'`,
    ],
    {
      env: environment,
      cwd,
      stdin: "ignore",
      stdout: "pipe",
      stderr: "ignore",
      // Its own process group, so the timeout also ends whatever the rc files started.
      detached: true,
    },
  );
  const timedOut = Promise.withResolvers<undefined>();
  const timer = setTimeout(() => {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // The group is already gone.
    }
    timedOut.resolve(undefined);
  }, timeoutMs);
  // What the rc files started may hold stdout open long after the shell is done with it, and in a
  // session of its own outlive the group, so the read never waits for the end of the stream.
  const reader = child.stdout.getReader();
  const decoder = new TextDecoder();
  let text = "";
  try {
    while (!text.includes(`${END}\n`)) {
      const read = await Promise.race([reader.read(), timedOut.promise]);
      if (read?.value === undefined) break;
      text += decoder.decode(read.value, { stream: true });
    }
    return text;
  } finally {
    clearTimeout(timer);
    await reader.cancel();
  }
}

/**
 * Reads the person's login shell once. The shell starts from only who the person is, never the
 * server's environment, and each kept variable it leaves unset falls back on its own.
 */
export async function readLoginEnvironment(person: {
  shell: string;
  home: string;
  username: string;
  timeoutMs?: number;
}): Promise<LoginEnvironment> {
  const known = person.username !== UNKNOWN_USER;
  const identity: Record<string, string> = {
    HOME: person.home,
    SHELL: person.shell,
    ...(known ? { USER: person.username, LOGNAME: person.username } : {}),
  };
  let found = new Map<string, string>();
  try {
    found = printed(
      await run(
        person.shell,
        identity,
        person.home,
        person.timeoutMs ?? TIMEOUT_MS,
      ),
    );
  } catch {
    // A shell that cannot start leaves every variable to its fallback.
  }
  const kept: Record<string, string> = {};
  for (const name of KEPT) {
    const value = found.get(name);
    if (value !== undefined && value !== "") kept[name] = value;
  }
  return {
    ...(known ? { USER: person.username, LOGNAME: person.username } : {}),
    LANG: FALLBACK_LANG,
    ...kept,
    HOME: kept["HOME"] ?? person.home,
    PATH: kept["PATH"] ?? FALLBACK_PATH,
  };
}

let memo: Promise<LoginEnvironment> | undefined;

/** The person's login environment, read on first use and kept for the server's life. */
export function loginEnvironment(): Promise<LoginEnvironment> {
  const shell = readEnv("SHELL");
  memo ??= readLoginEnvironment({
    shell: shell !== undefined && shell !== "" ? shell : "/bin/zsh",
    home: homedir(),
    username: userInfo().username,
  });
  return memo;
}
