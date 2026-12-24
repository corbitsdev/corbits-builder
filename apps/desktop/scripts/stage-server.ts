// Builds .desktop-build/stage at the repository root: what a packaged app ships beside its window. The server runs from
// source under bun, so this is the server's tree with its production dependencies, the built web
// interface it serves, and the bun binary that runs it. electron-builder copies it into the app's
// resources folder as `server` (electron-builder.yml). It sits outside apps/ because it holds a copy of
// the server's tree, tests included, which the repository's test and lint runs would otherwise find.
import { existsSync } from "node:fs";
import { chmod, cp, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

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

if (!existsSync(join(root, "apps/web/dist/index.html"))) {
  run(["bun", "run", "--cwd", "apps/web", "build"], root);
}

// Installed dependencies are rebuilt below, so they are left out of the copy.
const withoutInstalled = (source: string) =>
  !source.split("/").includes("node_modules");
for (const folder of ["apps/server", "packages", "plugins", "patches"]) {
  await cp(join(root, folder), join(stage, folder), {
    recursive: true,
    filter: withoutInstalled,
  });
}
// The server finds the interface at ../../web/dist from its own source.
await cp(join(root, "apps/web/dist"), join(stage, "apps/web/dist"), {
  recursive: true,
});

// The root manifest cut down to what the server needs, so a production install leaves out the
// web app's and the desktop app's dependencies, and keeps the versions and patches the root sets.
const manifest = (await Bun.file(join(root, "package.json")).json()) as {
  name: string;
  type: string;
  workspaces: { catalog: Record<string, string> };
  overrides: Record<string, string>;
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
      overrides: manifest.overrides,
      patchedDependencies: manifest.patchedDependencies,
    },
    null,
    2,
  )}\n`,
);
run(["bun", "install", "--production"], stage);

// The bun running this script is the one the app ships, so the binary matches this machine.
const bunName = "bun";
await mkdir(join(stage, "bin"), { recursive: true });
await cp(process.execPath, join(stage, "bin", bunName));
await chmod(join(stage, "bin", bunName), 0o755);

console.log(`Staged the server in ${stage}`);
