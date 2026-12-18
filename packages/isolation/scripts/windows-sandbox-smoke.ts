// Runs a few commands through the real Windows sandbox, without the app, an installer or a model, so
// a problem in the sandbox shows in seconds. It needs the sandbox to be set up on this machine (the
// first command does that; a desktop shows one UAC prompt, a CI runner's administrator session
// shows none).
//
//   bun packages/isolation/scripts/windows-sandbox-smoke.ts
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import { serveTargetHttp } from "../src/host.ts";
import {
  createTarget,
  type Target,
  type TargetOptions,
} from "../src/target.ts";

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

const targets: Target[] = [];
async function open(extra: Partial<TargetOptions> = {}) {
  const folder = await mkdtemp(join(base, "t-"));
  const made = await createTarget({
    paths: {
      workspace: join(folder, "workspace"),
      home: join(folder, "home"),
      bin: join(folder, "bin"),
      state: join(folder, "state"),
      socket: join(folder, "sock", "s.sock"),
    },
    commands: ["builder"],
    token: host.token,
    hostPort: host.port,
    hostToken: host.token,
    ...extra,
  });
  targets.push(made);
  return { target: made, folder };
}
const main = await open({ denyRead: [homedir()] });
const target = main.target;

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
  on: Target = target,
) {
  const started = Date.now();
  const result = await on.exec(command, { timeoutMs });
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
  await check(
    "runs a command",
    "echo hello",
    (r) => r.output.includes("hello"),
    600_000,
  );
  await check("runs as the sandbox user", "whoami", (r) =>
    r.output.includes("srt-sandbox"),
  );
  await check(
    "writes in its workspace",
    "echo marker123 > note.txt; cat note.txt",
    (r) => r.code === 0 && r.output.trim() === "marker123",
  );
  report(
    await Bun.file(join(main.folder, "workspace", "note.txt")).exists(),
    "the file landed in the real workspace folder",
  );
  await check(
    "cannot read outside its folders",
    `cat '${join(outside, "secret.txt")}'`,
    (r) =>
      !r.output.includes("canary") &&
      /denied|permission|not permitted/i.test(r.output),
  );
  await check(
    "cannot write outside its folders",
    `echo x > '${join(outside, "planted.txt")}'`,
    (r) => r.code !== 0 && /denied|permission|not permitted/i.test(r.output),
  );
  // The install's profile read grant would let commands list the home folder and read .gitconfig and
  // .npmrc, which can hold tokens. Builder installs without it.
  await check(
    "cannot list or read the host user's home",
    `ls '${homedir()}'; cat '${join(homedir(), ".gitconfig")}'`,
    (r) =>
      /not permitted|denied/i.test(r.output) && !r.output.includes("AppData"),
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
  await check("the builder command reaches the host", "builder ping", (r) =>
    r.output.includes("pong from host"),
  );
  // Bun's shell loses a program's output on `2>&1` on Windows; withWorkingRedirects works around it.
  await check(
    "2>&1 keeps a program's output and errors",
    `bun -e 'console.log("OUT");console.error("ERR")' 2>&1`,
    (r) => r.output.includes("OUT") && r.output.includes("ERR"),
  );
  await check(
    "builder --help 2>&1 | head prints",
    "builder --help 2>&1 | head -5",
    (r) => r.code === 0 && r.output.includes("builder ping"),
  );
  await check(
    "> file 2>&1 puts both in the file",
    `bun -e 'console.log("OUT");console.error("ERR")' > both.txt 2>&1; cat both.txt`,
    (r) => r.output.includes("OUT") && r.output.includes("ERR"),
  );
  await check(
    "2>&1 keeps the exit code",
    "bun -e 'process.exit(4)' 2>&1",
    (r) => r.code === 4,
  );
  // Bun's shell rejects heredocs on Windows; withHereDocuments rewrites them to a pipe.
  await check(
    "a heredoc writes its text exactly",
    "cat > h.txt <<'EOF'\nit's \"quoted\" $HOME `ls` \\n done\nEOF\ncat h.txt",
    (r) =>
      r.code === 0 && r.output.includes('it\'s "quoted" $HOME `ls` \\n done'),
  );
  await check(
    "an unquoted heredoc expands $( )",
    "cat <<EOF\nsub=$(echo sub)\nEOF",
    (r) => r.code === 0 && r.output.includes("sub=sub"),
  );
  const filler = `${"y".repeat(79)}\n`;
  await check(
    "a heredoc of 20,000 characters arrives whole",
    `cat > big.txt <<'EOF'\n${filler.repeat(250)}EOF\nwc -c big.txt`,
    (r) => r.code === 0 && r.output.includes("20000"),
  );
  await check(
    "a command that is too long says so briefly",
    `cat > huge.txt <<'EOF'\n${filler.repeat(400)}EOF`,
    (r) =>
      r.code !== 0 &&
      r.output.includes("too long for Windows") &&
      r.output.length < 600,
  );
  await check(
    "a command over the Windows limit outright says so too",
    `cat > huge.txt <<'EOF'\n${filler.repeat(500)}EOF`,
    (r) =>
      r.code !== 0 &&
      r.output.includes("too long for Windows") &&
      r.output.length < 600,
  );
  // What models write out of habit.
  await check(
    "&& runs the right side after success",
    "echo one && echo two",
    (r) => r.code === 0 && r.output.includes("one") && r.output.includes("two"),
  );
  await check(
    "&& skips the right side after failure, keeping the exit code",
    "cmd /c exit 2 && echo never",
    (r) => r.code === 2 && !r.output.includes("never"),
  );
  await check(
    "|| runs the right side after failure",
    "cmd /c exit 1 || echo recovered",
    (r) => r.code === 0 && r.output.includes("recovered"),
  );
  await check(
    "head, tail and wc work in a pipeline",
    "echo one > n.txt; echo two >> n.txt; echo three >> n.txt; cat n.txt | head -n 2 | wc -l && tail -n 1 n.txt && which head",
    (r) =>
      r.code === 0 &&
      /^2$/m.test(r.output) &&
      r.output.includes("three") &&
      r.output.includes("head.cmd"),
  );
  await check(
    "grep and printf work, alone and in pipelines",
    "printf 'alpha\\nBeta\\n%s\\n' gamma > g.txt; grep -n -i beta g.txt; cat g.txt | grep -c a; grep nomatch g.txt; echo status=$?; printf '%05d|%-3s|\\n' 42 ab",
    (r) =>
      r.output.includes("2:Beta") &&
      /^3$/m.test(r.output) &&
      r.output.includes("00042|ab |"),
  );
  await check(
    "grep -r walks a folder",
    "mkdir -p sub; echo needle > sub/a.txt; echo hay > sub/b.txt; grep -rn needle sub",
    (r) => r.code === 0 && /sub[\\/]a\.txt:1:needle/.test(r.output),
  );
  await check(
    "arguments with & | % ^ < > and quotes reach the supplied commands",
    `echo hi > 'a&b %x ^y.txt'; head -n 1 'a&b %x ^y.txt'; builder ping 'a&b|c %x% ^ <>'`,
    (r) =>
      r.output.includes("hi") &&
      !r.output.includes("refusing to pass argument"),
  );
  await check(
    "head ends a command that never stops",
    "yes | head -n 2",
    (r) =>
      r.code === 0 && !r.timedOut && r.output.trim().split(/\s+/).length === 2,
    30_000,
  );
  await check("common shell commands work", "ls; git --version", (r) =>
    r.output.includes("git version"),
  );
  await check(
    "installs a package",
    "bun init -y > /dev/null; bun add is-odd",
    (r) => r.code === 0 && /packages? installed/.test(r.output),
    180_000,
  );

  // What agents and previews need beyond the coordinator.
  const offline = await open({ network: "none" });
  await check(
    "an offline agent cannot reach the internet",
    `bun -e "fetch('https://example.com').then(r => console.log('reached')).catch(() => console.log('blocked'))"`,
    (r) => r.output.includes("blocked"),
    60_000,
    offline.target,
  );
  // Folders an agent is given beyond its own: one it may only read, one it may also change.
  const given = await mkdtemp(join(base, "given-"));
  await mkdir(join(given, "read"));
  await mkdir(join(given, "write"));
  await writeFile(join(given, "read", "note.txt"), "from-host");
  const reach = await open({
    readable: [join(given, "read")],
    writable: [join(given, "write")],
  });
  await check(
    "an agent reads and writes the folders it was given",
    `cat '${join(given, "read", "note.txt")}'; echo from-agent > '${join(given, "write", "out.txt")}'`,
    (r) => r.code === 0 && r.output.includes("from-host"),
    60_000,
    reach.target,
  );
  report(
    (
      await Bun.file(join(given, "write", "out.txt"))
        .text()
        .catch(() => "")
    ).includes("from-agent"),
    "what the agent wrote there is on the host",
  );
  await check(
    "it cannot change the folder it may only read",
    `echo x > '${join(given, "read", "planted.txt")}'`,
    (r) => /denied|permission|not permitted/i.test(r.output),
    60_000,
    reach.target,
  );
  const preview = await open({ allowLocalBinding: true });
  const server = preview.target.start(
    `bun -e "Bun.serve({ port: 5199, hostname: '127.0.0.1', fetch: () => new Response('hello from sandbox') }); setInterval(() => {}, 1000)"`,
  );
  let served = "";
  for (let i = 0; i < 20 && served === ""; i += 1) {
    await Bun.sleep(1000);
    served = await fetch("http://127.0.0.1:5199/").then(
      (r) => r.text(),
      () => "",
    );
  }
  await preview.target.stop(server);
  report(
    served === "hello from sandbox",
    "the host reaches a dev server running in the sandbox",
  );
  const [first, second] = await Promise.all([open(), open()]);
  const both = await Promise.all([
    first.target.exec("echo first", { timeoutMs: 120_000 }),
    second.target.exec("echo second", { timeoutMs: 120_000 }),
  ]);
  report(
    both[0].output.includes("first") && both[1].output.includes("second"),
    "two sandboxes run at once",
  );
  const started = Date.now();
  await check(
    "stops a command that runs too long",
    `bun -e "await Bun.sleep(60000)"`,
    (r) => r.timedOut && Date.now() - started < 20_000,
    4_000,
  );
} finally {
  for (const each of targets) await each.close?.();
  await host.close();
  await rm(root, { recursive: true, force: true }).catch(() => undefined);
}

console.log(
  failures === 0
    ? "\nAll checks passed."
    : `\n${String(failures)} check(s) failed.`,
);
process.exit(failures === 0 ? 0 : 1);
