import { realpathSync } from "node:fs";

const readEnv = (name: string): string | undefined => {
  const value = process.env[name]?.trim();
  if (!value) return undefined;
  return value;
};

const [plugin, ...argv] = process.argv.slice(2);
const socket = readEnv("BUILDER_SOCKET");
const hostUrl = readEnv("BUILDER_HOST_URL");
if (!plugin || (!socket && !hostUrl)) {
  process.stderr.write(
    "this command only runs inside a Builder isolation target\n",
  );
  process.exit(2);
}

// The folder as the model sees it: the shell's PWD keeps the links it walked through, such as
// agents/<id>, while process.cwd() is the physical folder behind them. The host maps either.
// Git Bash hands its children the folder in its own form, /c/Users/..., which Windows does not know.
const msysPath = (path: string | undefined) =>
  process.platform === "win32" && path
    ? path.replace(
        /^\/([a-zA-Z])(?=\/|$)/,
        (_, drive: string) => `${drive.toUpperCase()}:`,
      )
    : path;
const walked = msysPath(readEnv("PWD"));
// realpathSync checks every parent folder, which the Windows sandbox user may not look at; the
// native form asks Windows for the folder's final path and needs access to that folder only.
const real = (path: string) =>
  process.platform === "win32"
    ? realpathSync.native(path).toLowerCase()
    : realpathSync(path);
const cwd =
  walked && real(walked) === real(process.cwd()) ? walked : process.cwd();
// The shell tool gives commands no stdin, so this only waits when something is piped in.
const stdin = process.stdin.isTTY ? "" : await Bun.stdin.text();
const endpoint = hostUrl ? new URL(hostUrl).href : "http://host/";
const token = hostUrl
  ? (readEnv("BUILDER_HOST_TOKEN") ?? readEnv("BUILDER_TOKEN"))
  : readEnv("BUILDER_TOKEN");
const requestInit: BunFetchRequestInit & { timeout?: boolean } = {
  ...(hostUrl ? {} : socket ? { unix: socket } : {}),
  method: "POST",
  headers: {
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    "content-type": "application/json",
  },
  body: JSON.stringify({
    plugin,
    argv,
    stdin,
    cwd,
  }),
  // A command may wait on the host for as long as its work takes.
  timeout: false,
};
const response = await fetch(endpoint, requestInit);
const raw: unknown = await response.json();
const answer = typeof raw === "object" && raw !== null ? raw : {};
const out =
  "out" in answer && typeof answer.out === "string" ? answer.out : undefined;
const err =
  "err" in answer && typeof answer.err === "string" ? answer.err : undefined;
const code =
  "code" in answer &&
  typeof answer.code === "number" &&
  Number.isInteger(answer.code)
    ? answer.code
    : 1;
if (out) process.stdout.write(out.endsWith("\n") ? out : `${out}\n`);
if (err) process.stderr.write(err.endsWith("\n") ? err : `${err}\n`);
process.exit(code);
