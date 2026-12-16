import { EventEmitter } from "node:events";
import { cp, mkdtemp, rm } from "node:fs/promises";
import { createServer, type AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";

const [app, production] = Bun.argv.slice(2);
if (!app || !production) {
  console.error(
    "usage: bun ready.ts <app folder> '<stack.production as JSON>'",
  );
  process.exit(2);
}

const START_SECONDS = 60;
const notReady = (why: string, output = ""): never => {
  console.log(
    `NOT READY: ${why}${output ? `\n--- end of its output ---\n${output.trim().split("\n").slice(-30).join("\n")}` : ""}`,
  );
  process.exit(1);
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

function parsed(text: string): Record<string, unknown> {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return notReady(
      "stack.production is not JSON; give it exactly as your assignment shows it",
    );
  }
  if (!isRecord(value)) {
    return notReady(
      "stack.production must be a JSON object; give it exactly as your assignment shows it",
    );
  }
  return value;
}
const { install, build, start, port, data } = parsed(production);
for (const [field, value] of Object.entries({ install, build, start }))
  if (typeof value !== "string" || value.trim() === "")
    notReady(`stack.production has no ${field} command`);
if (typeof port !== "string" || !/^[A-Z_][A-Z0-9_]*$/.test(port))
  notReady(
    "stack.production.port does not name the variable the app answers on, such as PORT",
  );
if (
  !Array.isArray(data) ||
  !data.every(
    (folder) =>
      typeof folder === "string" &&
      !folder.startsWith("/") &&
      !folder.split("/").includes(".."),
  )
)
  notReady("stack.production.data is not a list of folders inside the app");

const copy = await mkdtemp(join(tmpdir(), "ready-"));
const skipped = new Set([
  "node_modules",
  ".git",
  "dist",
  "target",
  ".venv",
  "venv",
  "__pycache__",
  ".next",
  ".nuxt",
]);
await cp(app, copy, {
  recursive: true,
  filter: (path) =>
    !relative(app, path)
      .split("/")
      .some((part) => skipped.has(part)),
});

async function run(label: string, command: string) {
  const child = Bun.spawn(["sh", "-c", command], {
    cwd: copy,
    stdout: "pipe",
    stderr: "pipe",
  });
  const [code, out, err] = await Promise.all([
    child.exited,
    new Response(child.stdout).text(),
    new Response(child.stderr).text(),
  ]);
  if (code !== 0) {
    await rm(copy, { recursive: true, force: true });
    notReady(
      `${label} failed (exit ${String(code)}): ${command}`,
      `${out}\n${err}`,
    );
  }
  console.log(`${label}: ok`);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const probe = createServer();
    if (probe instanceof EventEmitter) probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const { port: free } = probe.address() as AddressInfo;
      probe.close(() => resolve(free));
    });
  });
}

await run("install", install as string);
await run("build", build as string);

async function collectOutput(proc: Bun.Subprocess<"ignore", "pipe", "pipe">) {
  const parts = await Promise.all([
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  return parts.join("\n");
}

const listening = await freePort();
const server = Bun.spawn(
  [
    "env",
    "NODE_ENV=production",
    `${port as string}=${String(listening)}`,
    "sh",
    "-c",
    start as string,
  ],
  {
    cwd: copy,
    stdout: "pipe",
    stderr: "pipe",
    // Its own process group, so stopping it stops what start started.
    detached: true,
  },
);
const output = collectOutput(server);
let answered: number | undefined;
for (
  let waited = 0;
  waited < START_SECONDS * 2 &&
  answered === undefined &&
  server.exitCode === null;
  waited++
) {
  answered = await fetch(`http://127.0.0.1:${String(listening)}/`, {
    redirect: "manual",
    signal: AbortSignal.timeout(2000),
  }).then(
    (response) =>
      response.status >= 200 && response.status < 400
        ? response.status
        : undefined,
    // Refused until it listens; the loop ends when it answers, exits or runs out of time.
    () => undefined,
  );
  if (answered === undefined) await Bun.sleep(500);
}
const exited = server.exitCode;
try {
  process.kill(-server.pid, "SIGTERM");
} catch (error) {
  if ((error as NodeJS.ErrnoException).code !== "ESRCH") throw error;
}
await server.exited;
await rm(copy, { recursive: true, force: true });
if (answered === undefined)
  notReady(
    exited !== null
      ? `start ended (exit ${String(exited)}) before the app answered: ${String(start)}`
      : `the app did not answer on ${String(port)}=${String(listening)} within ${String(START_SECONDS)} s of start`,
    await output,
  );
console.log(
  `READY: it installs, builds, starts and answers ${String(answered)} on the port ${String(port)} names`,
);
