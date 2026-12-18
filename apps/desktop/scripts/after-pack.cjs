// electron-builder never copies a folder named node_modules into a package, so the server's
// installed dependencies go into the app's resources after packing, before the installer is made:
// the root one holding bun's store, and one in each workspace (apps/server, packages/*, plugins/*)
// whose symlinks point into that store. Symlinks stay symlinks, with their relative targets. A hoisted
// install (stage-server.ts) has no store; its few links, to the workspaces, are copied as folders.
//
// On macOS the finished app is then signed ad-hoc here, with one codesign over the whole bundle.
// electron-builder's own signing walks every file from Node and ran out of file handles on the
// GitHub runner (EMFILE), so its signing stays off (`identity: null`) and this does it instead.
const childProcess = require("node:child_process");
const fs = require("node:fs/promises");
const nodeFs = require("node:fs");
const path = require("node:path");
const util = require("node:util");

const STAGE = path.join(__dirname, "../../../.desktop-build/stage");

async function workspaces() {
  const found = [".", "apps/server"];
  for (const parent of ["packages", "plugins"]) {
    for (const entry of await fs.readdir(path.join(STAGE, parent), {
      withFileTypes: true,
    })) {
      if (entry.isDirectory()) found.push(`${parent}/${entry.name}`);
    }
  }
  return found;
}

// electron-builder signs the .exe files it copies in as resources, such as bun.exe, but this hook adds
// the server's node_modules afterwards, so two kinds of program in them go unsigned: the sandbox
// helper (srt-win.exe) and native modules. Windows judges each program by its own signature. They go
// through the same signing as the rest, which does nothing until a certificate is configured
// (apps/desktop/SIGNING.md).
async function signServerPrograms(context, server) {
  if (context.electronPlatformName !== "win32") return;
  const programs = [];
  const visit = async (folder) => {
    for (const entry of await fs.readdir(folder, { withFileTypes: true })) {
      const file = path.join(folder, entry.name);
      // A link is not entered, so the bun store is walked once, through its real folders.
      if (entry.isDirectory()) await visit(file);
      else if (/(^srt-win\.exe|\.node)$/i.test(entry.name)) programs.push(file);
    }
  };
  await visit(server);
  for (const file of programs) await context.packager.signIf(file);
}

exports.default = async function afterPack(context) {
  const hasStore = nodeFs.existsSync(path.join(STAGE, "node_modules/.bun"));
  const server = path.join(
    context.packager.getResourcesDir(context.appOutDir),
    "server",
  );
  for (const folder of await workspaces()) {
    const from = path.join(STAGE, folder, "node_modules");
    if (nodeFs.existsSync(from))
      await fs.cp(from, path.join(server, folder, "node_modules"), {
        recursive: true,
        ...(hasStore ? { verbatimSymlinks: true } : { dereference: true }),
      });
  }
  await signServerPrograms(context, server);

  // Ad-hoc, with no developer certificate yet: the bundle's contents are sealed, so Gatekeeper
  // judges the app as unidentified (Open Anyway in System Settings, Privacy & Security gets past it;
  // since macOS 15 a right-click Open no longer does) and not as damaged. Without
  // this the executable carries only a bare signature and `codesign --verify` fails. Hardened
  // runtime is left off: it rejects Electron's own frameworks under an ad-hoc signature.
  if (context.electronPlatformName === "darwin") {
    const app = path.join(
      context.appOutDir,
      `${context.packager.appInfo.productFilename}.app`,
    );
    const run = util.promisify(childProcess.execFile);
    await run("codesign", ["--force", "--deep", "--sign", "-", app]);
    await run("codesign", ["--verify", "--deep", "--strict", app]);
  }
};
