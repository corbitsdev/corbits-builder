// Checks the packaged app's server the way an installed app would run it: from the packaged folder
// alone, with its own bun, after the staged copy it was built from is gone. Run it after `package`,
// on the machine that packaged. A link in the package or a missing dependency fails it.
import { existsSync, lstatSync, readdirSync, rmSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inheritedEnvironment } from "../src/environment.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const build = join(root, ".desktop-build");
const release = join(build, "release");
const READY_TIMEOUT_MS = 90_000;
const STOP_TIMEOUT_MS = 20_000;

function packagedServer(): string {
  if (process.platform === "win32")
    return join(release, "win-unpacked", "resources", "server");
  if (process.platform === "darwin") {
    const unpacked = process.arch === "arm64" ? "mac-arm64" : "mac";
    return join(
      release,
      unpacked,
      "Corbits Builder.app",
      "Contents",
      "Resources",
      "server",
    );
  }
  throw new Error(`No packaged app is built on ${process.platform}.`);
}

/** Every link under a folder, junctions included: lstat reports them as links. */
function linksUnder(folder: string): string[] {
  const found: string[] = [];
  for (const name of readdirSync(folder)) {
    const path = join(folder, name);
    const info = lstatSync(path);
    if (info.isSymbolicLink()) found.push(path);
    else if (info.isDirectory()) found.push(...linksUnder(path));
  }
  return found;
}

async function freePort(): Promise<number> {
  const probe = createServer();
  await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
  const address = probe.address();
  await new Promise((done) => probe.close(done));
  if (address === null || typeof address === "string")
    throw new Error("No free port.");
  return address.port;
}

function fail(message: string): never {
  console.error(`smoke: ${message}`);
  process.exit(1);
}

const server = packagedServer();
const bunName = process.platform === "win32" ? "bun.exe" : "bun";
const bun = join(server, "bin", bunName);

// Windows installs bun's hoisted layout, and so does `package --flat` anywhere: neither may hold a
// link. A macOS package keeps bun's store of relative links, which is fine there.
const stored = existsSync(join(server, "node_modules", ".bun"));
if (process.platform === "win32" || !stored) {
  const links = linksUnder(server);
  if (links.length > 0)
    fail(
      `the package holds ${String(links.length)} link(s), the first at ${links[0] ?? ""}`,
    );
  console.log("smoke: the package holds no links");
} else {
  console.log("smoke: the package keeps bun's linked store (macOS)");
}

// Nothing may resolve through the staged copy the package was made from.
rmSync(join(build, "stage"), { recursive: true, force: true });

const data = await mkdtemp(join(tmpdir(), "builder-smoke-"));
const port = await freePort();
// The server's Files origin has a port of its own; unset, it takes the one after PORT.
const filesPort = await freePort();
const child = Bun.spawn([bun, "apps/server/src/main.ts"], {
  cwd: server,
  env: {
    ...inheritedEnvironment,
    BUILDER_DATA: data,
    PORT: String(port),
    FILES_PORT: String(filesPort),
    BUILDER_SINGLE_USER: "1",
    BUILDER_STOP_ON_STDIN_EOF: "1",
  },
  stdin: "pipe",
  stdout: "pipe",
  stderr: "pipe",
});

let output = "";
const decoder = new TextDecoder();
async function collect(stream: ReadableStream<Uint8Array>): Promise<void> {
  for await (const chunk of stream) output += decoder.decode(chunk);
}
void collect(child.stdout);
void collect(child.stderr);

async function ready(): Promise<URL> {
  const deadline = Date.now() + READY_TIMEOUT_MS;
  while (Date.now() < deadline) {
    const line = /Builder server is at (http:\/\/\S+)/.exec(output);
    if (line?.[1] !== undefined) return new URL(line[1]);
    if (child.exitCode !== null)
      fail(`the server exited ${String(child.exitCode)}:\n${output}`);
    await Bun.sleep(250);
  }
  return fail(`the server was not ready in time:\n${output}`);
}

try {
  const url = await ready();
  const response = await fetch(`http://127.0.0.1:${String(port)}/`);
  if (response.status !== 200)
    fail(`GET / answered ${String(response.status)}`);
  const page = await response.text();
  if (!page.includes("<html"))
    fail(`GET / did not return the interface (from ${url.origin})`);
  console.log(`smoke: the packaged server answered on port ${String(port)}`);

  // The server's stdin is its lifeline, as in the app: closing it must stop the server.
  await child.stdin.end();
  const stopped = await Promise.race([
    child.exited.then(() => true),
    Bun.sleep(STOP_TIMEOUT_MS).then(() => false),
  ]);
  if (!stopped) fail("the server did not stop when its input closed");
  console.log("smoke: the server stopped when its input closed");
} finally {
  if (child.exitCode === null) child.kill();
  await rm(data, { recursive: true, force: true });
}
