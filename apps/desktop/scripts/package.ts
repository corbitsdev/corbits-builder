// Builds the installer for the machine it runs on: the app's code, the staged server, then
// electron-builder. A script and not a shell line in package.json so it runs the same on macOS and
// Windows. The output is .desktop-build/release (electron-builder.yml).
import { fileURLToPath } from "node:url";
import { inheritedEnvironment } from "../src/environment.ts";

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

// Windows signing through Azure Artifact Signing, switched on by these four settings together. A
// certificate file needs none of this: electron-builder reads WIN_CSC_LINK and WIN_CSC_KEY_PASSWORD
// itself. With neither, the installer is built unsigned. See apps/desktop/SIGNING.md.
function azureSigningArguments(): string[] {
  const settings = {
    publisherName: inheritedEnvironment["WINDOWS_SIGN_PUBLISHER"],
    endpoint: inheritedEnvironment["WINDOWS_SIGN_ENDPOINT"],
    codeSigningAccountName: inheritedEnvironment["WINDOWS_SIGN_ACCOUNT"],
    certificateProfileName: inheritedEnvironment["WINDOWS_SIGN_PROFILE"],
  };
  const named = Object.entries(settings).filter(
    (entry): entry is [string, string] => !!entry[1],
  );
  if (named.length === 0) return [];
  if (named.length < 4)
    throw new Error(
      "Azure signing needs WINDOWS_SIGN_PUBLISHER, _ENDPOINT, _ACCOUNT and _PROFILE together",
    );
  return named.map(([key, value]) => `-c.win.azureSignOptions.${key}=${value}`);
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
  ...azureSigningArguments(),
]);
