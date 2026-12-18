// Runs a few commands through the real Windows sandbox, without the app, an installer or a model, so
// a problem in the sandbox shows in seconds. It needs the sandbox to be set up on this machine (the
// first command does that and shows one UAC prompt).
//
//   bun packages/isolation/scripts/windows-sandbox-smoke.ts
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { serveTargetHttp } from "../src/host.ts";
import { createTarget } from "../src/target.ts";

if (process.platform !== "win32") {
  console.log("This smoke test is for Windows.");
  process.exit(0);
}

const base = join(
  process.env["LOCALAPPDATA"] ?? join(homedir(), "AppData", "Local"),
  "corbits",
  "smoke",
);
await mkdir(base, { recursive: true });
const root = await mkdtemp(join(base, "run-"));
const outside = join(root, "outside");
await mkdir(outside, { recursive: true });
await writeFile(join(outside, "secret.txt"), "canary");

// The `builder` command inside the sandbox calls this host over HTTP, as in the app.
const host = await serveTargetHttp([
  {
    name: "ping",
    description: "Answers, so a test can see the command reached the host.",
    run: () => Promise.resolve("pong from host"),
  },
]);

const target = await createTarget({
  paths: {
    workspace: join(root, "workspace"),
    home: join(root, "home"),
    bin: join(root, "bin"),
    state: join(root, "state"),
    socket: join(root, "sock", "s.sock"),
  },
  commands: ["builder"],
  token: host.token,
  hostPort: host.port,
  hostToken: host.token,
  denyRead: [homedir()],
});

let failures = 0;
const report = (passed: boolean, line: string) => {
  if (!passed) failures += 1;
  console.log(`${passed ? "PASS" : "FAIL"}  ${line}`);
};

type Result = { code: number; output: string; timedOut: boolean };
async function check(
  name: string,
  command: string,
  ok: (result: Result) => boolean,
  timeoutMs = 60_000,
) {
  const started = Date.now();
  const result = await target.exec(command, { timeoutMs });
  const shown = result.output.replace(/\s+/g, " ").trim().slice(0, 160);
  const took = String(Date.now() - started);
  const timedOut = result.timedOut ? ", timed out" : "";
  report(
    ok(result),
    `${name}  (${took} ms, exit ${String(result.code)}${timedOut})  ${shown}`,
  );
}

try {
  // The first command pays for the sandbox's one-time folder grants.
  await check("runs a command", "echo hello", (r) => r.output.includes("hello"), 600_000);
  await check("runs as the sandbox user", "whoami", (r) => r.output.includes("srt-sandbox"));
  await check(
    "writes in its workspace",
    "Set-Content note.txt marker123; Get-Content note.txt",
    (r) => r.code === 0 && r.output.trim() === "marker123",
  );
  report(
    await Bun.file(join(root, "workspace", "note.txt")).exists(),
    "the file landed in the real workspace folder",
  );
  await check(
    "cannot read outside its folders",
    `Get-Content '${join(outside, "secret.txt")}'`,
    (r) => !r.output.includes("canary") && /denied/i.test(r.output),
  );
  await check(
    "cannot write outside its folders",
    `Set-Content '${join(outside, "planted.txt")}' x; Test-Path '${join(outside, "planted.txt")}'`,
    (r) => /denied/i.test(r.output) && !/^True$/m.test(r.output),
  );
  await check("can run bun", "bun --version", (r) => r.code === 0);
  await check("passes an exit code back", "exit 3", (r) => r.code === 3);
  // curl.exe uses Windows' Schannel, which cannot get credentials under the sandbox's restricted
  // token. Bun, git and Node use OpenSSL and work, and Bun is what agents install packages with.
  await check(
    "internet goes through the proxy (bun)",
    `bun -e "fetch('https://example.com').then(r => console.log('status', r.status))"`,
    (r) => r.output.includes("status 200"),
  );
  await check(
    "the builder command reaches the host",
    "builder ping",
    (r) => r.output.includes("pong from host"),
  );
  const started = Date.now();
  await check(
    "stops a command that runs too long",
    "Start-Sleep 60",
    (r) => r.timedOut && Date.now() - started < 20_000,
    4_000,
  );
} finally {
  await target.close?.();
  await host.close();
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}

console.log(
  failures === 0
    ? "\nAll checks passed."
    : `\n${String(failures)} check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
