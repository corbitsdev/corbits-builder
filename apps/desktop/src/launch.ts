/**
 * Starts the app in Electron from a copy of Electron's bundle with Corbits Builder's name and icon.
 *
 * macOS takes the name in the Dock and the app menu, and the icon in Spotlight and Finder, from the
 * bundle, which the app can't change at run time, and renaming the app inside Electron would move
 * its data folder (and the session in it). The copy is an APFS clone, made again only when Electron,
 * the icon or this file changes.
 */
import { execFileSync, spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

const NAME = "Corbits Builder";
const APP_DIR = join(import.meta.dir, "..");
const ICON = join(APP_DIR, "assets", "icons", "blueprint.png");

function namedExecutable(): string {
  // Outside Electron, the electron package exports the path to its executable, not its API.
  const executable: unknown = createRequire(import.meta.url)("electron");
  if (typeof executable !== "string")
    throw new Error("Electron is not installed.");
  if (process.platform !== "darwin") return executable;
  const source = dirname(dirname(dirname(executable)));
  const bundle = join(APP_DIR, "dist", `${NAME}.app`);
  const stamp = join(APP_DIR, "dist", `${NAME}.source`);
  const recipe = new Bun.CryptoHasher("sha256")
    .update(source)
    .update(readFileSync(import.meta.path))
    .update(readFileSync(ICON))
    .digest("hex");
  const current = existsSync(stamp) && readFileSync(stamp, "utf8") === recipe;
  if (!current || !existsSync(bundle)) {
    rmSync(bundle, { recursive: true, force: true });
    execFileSync("cp", ["-cR", source, bundle]);
    const plist = join(bundle, "Contents", "Info.plist");
    for (const key of ["CFBundleName", "CFBundleDisplayName"]) {
      execFileSync("plutil", ["-replace", key, "-string", NAME, plist]);
    }
    const icon = join(bundle, "Contents", "Resources", "electron.icns");
    execFileSync("sips", ["-s", "format", "icns", ICON, "--out", icon]);
    // Editing the bundle breaks its ad hoc signature, which macOS checks at launch.
    execFileSync("codesign", ["--force", "--deep", "--sign", "-", bundle]);
    writeFileSync(stamp, recipe);
  }
  return join(bundle, "Contents", "MacOS", "Electron");
}

const child = spawn(namedExecutable(), [APP_DIR, ...process.argv.slice(2)], {
  stdio: "inherit",
});
child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => child.kill(signal));
}
