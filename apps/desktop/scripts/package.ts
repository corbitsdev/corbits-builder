// Builds the installer for the machine it runs on: the app's code, the staged server, then
// electron-builder. A script and not a shell line in package.json. The output is
// .desktop-build/release (electron-builder.yml).
import { fileURLToPath } from "node:url";

const desktop = fileURLToPath(new URL("../", import.meta.url));
const root = fileURLToPath(new URL("../../../", import.meta.url));

function run(command: string[]): void {
  const result = Bun.spawnSync(command, {
    cwd: desktop,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0)
    throw new Error(`${command.join(" ")} exited ${String(result.exitCode)}`);
}

// electron-builder refuses to run without a version. The interface shows the web app's (see
// apps/web/vite.config.ts), and a release bumps that manifest, so the installer takes it too and the
// two always agree. The root manifest has none; a checkout with neither still packages.
const manifestVersion = async (path: string) =>
  ((await Bun.file(path).json()) as { version?: string }).version;
const version =
  (await manifestVersion(`${root}apps/web/package.json`)) ??
  (await manifestVersion(`${root}package.json`));

// `--dir` stops at the unpacked app (.desktop-build/release/mac-arm64), which runs as it is: for
// trying a change without waiting to compress it into a disk image.
const unpackedOnly = process.argv.includes("--dir");

run(["bun", "run", "build"]);
run(["bun", "run", "stage"]);
run([
  "bun",
  "run",
  "installer",
  `-c.extraMetadata.version=${version ?? "0.0.0"}`,
  ...(unpackedOnly ? ["--dir"] : []),
]);
