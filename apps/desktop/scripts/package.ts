// Builds the installer for the machine it runs on: the app's code, the staged server, then
// electron-builder. A script and not a shell line in package.json so it runs the same on macOS and
// Windows. The output is .desktop-build/release (electron-builder.yml).
import { fileURLToPath } from "node:url";
import { inheritedEnvironment } from "../src/environment.ts";
import { describeCheckout, stampedVersion } from "./build-version.ts";

const desktop = fileURLToPath(new URL("../", import.meta.url));
const root = fileURLToPath(new URL("../../../", import.meta.url));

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

// electron-builder refuses to run without a version. The interface shows the web app's (see
// apps/web/vite.config.ts), and a release bumps that manifest, so the installer takes it too and the
// two always agree. The root manifest has none; a checkout with neither still packages.
const manifestVersion = async (path: string) =>
  ((await Bun.file(path).json()) as { version?: string }).version;
const version =
  (await manifestVersion(`${root}apps/web/package.json`)) ??
  (await manifestVersion(`${root}package.json`));

const buildVersion = stampedVersion(version ?? "0.0.0", describeCheckout(root));
console.log(`Building version ${buildVersion}`);

// What the interface and the installer call this build (see build-version.ts). The web build and
// the staging check read it from the environment, so all of them say the same thing.
function run(command: string[]): void {
  const result = Bun.spawnSync(command, {
    cwd: desktop,
    env: {
      ...inheritedEnvironment,
      BUILDER_BUILD_VERSION: buildVersion,
    },
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0)
    throw new Error(`${command.join(" ")} exited ${String(result.exitCode)}`);
}

// `--dir` stops at the unpacked app (.desktop-build/release/win-unpacked on Windows), which runs as it
// is: for trying a change without waiting to compress and then run the installer.
const unpackedOnly = process.argv.includes("--dir");

run(["bun", "run", "build"]);
// Other arguments go to the staging script (`--flat`).
run([
  "bun",
  "run",
  "stage",
  ...process.argv.slice(2).filter((a) => a !== "--dir"),
]);
run([
  "bun",
  "run",
  "installer",
  `-c.extraMetadata.version=${buildVersion}`,
  ...(unpackedOnly ? ["--dir"] : []),
  ...azureSigningArguments(),
]);
