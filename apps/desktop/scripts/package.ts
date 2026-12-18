// Builds the installer for the machine it runs on: the app's code, the staged server, then
// electron-builder. A script and not a shell line in package.json so it runs the same on macOS and
// Windows. The output is .desktop-build/release (electron-builder.yml).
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

// electron-builder refuses to run without a version. The repository's own is the root manifest's,
// and a checkout whose root has none still packages.
const { version } = (await Bun.file(`${root}package.json`).json()) as {
  version?: string;
};

run(["bun", "run", "build"]);
// Arguments go to the staging script (`--flat`).
run(["bun", "run", "stage", ...process.argv.slice(2)]);
run([
  "bun",
  "run",
  "installer",
  `-c.extraMetadata.version=${version ?? "0.0.0"}`,
]);
