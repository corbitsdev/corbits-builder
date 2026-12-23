// Builds .desktop-build/stage at the repository root: what a packaged app ships beside its window. The server runs from
// source under bun, so this is the server's tree with its production dependencies, the built web
// interface it serves, and the bun binary that runs it. electron-builder copies it into the app's
// resources folder as `server` (electron-builder.yml). It sits outside apps/ because it holds a copy of
// the server's tree, tests included, which the repository's test and lint runs would otherwise find.
import { chmod, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { inheritedEnvironment } from "../src/environment.ts";
import { findCarriageReturns } from "./line-endings.ts";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const stage = fileURLToPath(
  new URL("../../../.desktop-build/stage/", import.meta.url),
);

function run(command: string[], cwd: string): void {
  const result = Bun.spawnSync(command, {
    cwd,
    stdout: "inherit",
    stderr: "inherit",
  });
  if (result.exitCode !== 0)
    throw new Error(`${command.join(" ")} exited ${String(result.exitCode)}`);
}

await rm(stage, { recursive: true, force: true });
await mkdir(stage, { recursive: true });

// Always built: a dist left from an earlier checkout once shipped an interface at the wrong version.
run(["bun", "run", "--cwd", "apps/web", "build"], root);

// Installed dependencies are rebuilt below, so they are left out of the copy. A Windows path
// separates its folders with a backslash.
const withoutInstalled = (source: string) =>
  !source.split(/[\\/]/).includes("node_modules");
const copied = ["apps/server", "packages", "plugins", "patches"];
for (const folder of copied) {
  await cp(join(root, folder), join(stage, folder), {
    recursive: true,
    filter: withoutInstalled,
  });
}
// A checkout with Windows line endings (Git for Windows and GitHub's Windows runners do this by
// default) would ship text a model cannot edit reliably. Failing here is better than shipping it.
const windowsEndings = await findCarriageReturns(stage, copied);
if (windowsEndings.length > 0) {
  const shown = windowsEndings.slice(0, 8).join("\n  ");
  const more =
    windowsEndings.length > 8
      ? `\n  ... and ${String(windowsEndings.length - 8)} more`
      : "";
  throw new Error(
    `${String(windowsEndings.length)} files have Windows line endings (CRLF), so the package would ship them:\n  ${shown}${more}\n` +
      "Check the repository out with LF line endings: `git config core.autocrlf input`, then " +
      "`git rm -r --cached -q . && git reset -q --hard`. In CI, set core.autocrlf to false before checkout.",
  );
}
// The server finds the interface at ../../web/dist from its own source.
await cp(join(root, "apps/web/dist"), join(stage, "apps/web/dist"), {
  recursive: true,
});

// The interface takes its version from the build (BUILDER_BUILD_VERSION, set by package.ts) or else
// the web app's manifest. Check the bundle says so, so an old build never ships under a new version.
const webManifest = (await Bun.file(
  join(root, "apps/web/package.json"),
).json()) as {
  version: string;
};
const stamped = inheritedEnvironment["BUILDER_BUILD_VERSION"];
const version =
  stamped === undefined || stamped === "" ? webManifest.version : stamped;
let bundled = false;
for (const file of new Bun.Glob("assets/*.js").scanSync(
  join(stage, "apps/web/dist"),
))
  if (
    (await Bun.file(join(stage, "apps/web/dist", file)).text()).includes(
      `\`${version}\``,
    )
  )
    bundled = true;
if (!bundled)
  throw new Error(
    `The built interface does not contain version ${version}; rebuild apps/web.`,
  );

// The root manifest cut down to what the server needs, so a production install leaves out the
// web app's and the desktop app's dependencies, and keeps the patches the server's packages need.
const manifest = (await Bun.file(join(root, "package.json")).json()) as {
  name: string;
  type: string;
  workspaces: { catalog: Record<string, string> };
  patchedDependencies: Record<string, string>;
};
await writeFile(
  join(stage, "package.json"),
  `${JSON.stringify(
    {
      name: manifest.name,
      private: true,
      type: manifest.type,
      workspaces: {
        packages: ["apps/server", "packages/*", "plugins/*"],
        catalog: manifest.workspaces.catalog,
      },
      patchedDependencies: manifest.patchedDependencies,
    },
    null,
    2,
  )}\n`,
);
// An installer cannot rely on symlinks: Windows needs privileges to make them, and its archiver and
// installer do not carry them. So Windows gets bun's hoisted layout, real folders with no store of
// links between packages. `--flat` asks for it on any machine, to try it locally.
const flat = process.platform === "win32" || process.argv.includes("--flat");
run(
  ["bun", "install", "--production", ...(flat ? ["--linker", "hoisted"] : [])],
  stage,
);

// The bun running this script is the one the app ships, so the binary matches this machine.
const bunName = process.platform === "win32" ? "bun.exe" : "bun";
await mkdir(join(stage, "bin"), { recursive: true });
await cp(process.execPath, join(stage, "bin", bunName));
await chmod(join(stage, "bin", bunName), 0o755);

console.log(`Staged the server in ${stage}`);
