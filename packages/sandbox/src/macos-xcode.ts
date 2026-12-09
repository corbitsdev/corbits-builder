import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import type { PlatformProfile } from "./posix-sandbox.ts";

// Measured in /tmp/seatbelt-xcode-proof-2026-12-07/run-1: the smallest set that lets xcrun, swiftc,
// swift build --disable-sandbox and simctl (boot, install, launch, screenshot) run under the profile.
const DEVELOPER_DIR_LINK = "/private/var/select/developer_dir";
const XCODE_READ_PATHS = [
  DEVELOPER_DIR_LINK,
  "/Library/Preferences",
  "/Library/Developer",
  // On macOS 14 Xcode's device frameworks load MobileDevice and Mercury from here.
  "/Library/Apple/System/Library/PrivateFrameworks",
  "/private/var/run/com.apple.security.cryptexd/mnt",
] as const;
const XCODE_USER_READ_PATHS = [
  "Library/Developer/CoreSimulator",
  "Library/Developer/CoreDevice",
  "Library/Logs/CoreSimulator",
  "Library/Preferences",
] as const;
const XCODE_USER_WRITE_PATHS = [
  "Library/Developer/CoreSimulator",
  "Library/Logs/CoreSimulator",
] as const;
const XCODE_MACH_SERVICES = [
  "com.apple.CoreSimulator.CoreSimulatorService",
  // On macOS 14 a runtime is unavailable ("liblaunch_sim.dylib could not be opened") without it.
  "com.apple.CoreSimulator.SimLaunchHost-arm64",
  "com.apple.CoreSimulator.simdiskimaged",
  "com.apple.DiskArbitration.diskarbitrationd",
] as const;
// xcrun keeps its cache file in these per-user folders, which differ on every Mac.
const DARWIN_USER_FOLDERS = ["DARWIN_USER_TEMP_DIR", "DARWIN_USER_CACHE_DIR"];

function darwinUserFolder(name: string) {
  const result = Bun.spawnSync(["getconf", name]);
  if (result.exitCode !== 0)
    throw new Error(`darwin_folder_unavailable:${name}`);
  return realpathSync(result.stdout.toString().trim());
}

// The Xcode xcode-select chose, which is not always /Applications/Xcode.app (CI images name it by version).
function selectedXcode() {
  const developer = realpathSync(DEVELOPER_DIR_LINK);
  const app = developer.indexOf(".app/");
  if (app < 0) return developer;
  return developer.slice(0, app + ".app".length);
}

/** The access Xcode command line work needs on a Mac; pass it as the executor's platformProfile. */
export function macosXcodeProfile(): PlatformProfile {
  const home = homedir();
  const userFolders = DARWIN_USER_FOLDERS.map(darwinUserFolder);
  return {
    readPaths: [
      ...XCODE_READ_PATHS,
      selectedXcode(),
      ...XCODE_USER_READ_PATHS.map((path) => join(home, path)),
      ...userFolders,
    ],
    writePaths: [
      ...XCODE_USER_WRITE_PATHS.map((path) => join(home, path)),
      ...userFolders,
    ],
    machServices: [...XCODE_MACH_SERVICES],
  };
}
