import { readFileSync } from "node:fs";
import { arch, platform, release } from "node:os";
import { resolve } from "node:path";
import type { WorkspaceDiagnostics } from "@corbits-builder/schemas/diagnostics";
import { isSingleUserMode } from "../auth/local-session.ts";
import { coreVersion } from "../core/runtime.ts";

const REPOSITORY = resolve(import.meta.dir, "..", "..", "..", "..");
// The product's version is the interface's: the server ships with the build of it that it serves.
const PRODUCT_PACKAGE = resolve(REPOSITORY, "apps", "web", "package.json");
const STARTED_AT = new Date().toISOString();

type Build = WorkspaceDiagnostics["build"];
let known: Omit<Build, "mode"> | undefined;

// A checkout knows its commit; an image built without its .git, or a host without git, does not.
function git(...args: string[]): string | null {
  try {
    const run = Bun.spawnSync(["git", "-C", REPOSITORY, ...args], {
      stdout: "pipe",
      stderr: "ignore",
    });
    const out = run.stdout.toString().trim();
    return run.success && out !== "" ? out : null;
  } catch {
    return null;
  }
}

/** What this server is built from and runs on, read once: none of it changes while it runs. */
export function buildInfo(): Build {
  known ??= {
    serverVersion: (
      JSON.parse(readFileSync(PRODUCT_PACKAGE, "utf8")) as { version: string }
    ).version,
    commit: git("rev-parse", "HEAD"),
    committedAt: git("log", "-1", "--format=%cI"),
    startedAt: STARTED_AT,
    coreVersion: coreVersion(),
    bunVersion: Bun.version,
    os: { platform: platform(), release: release(), arch: arch() },
  };
  return { ...known, mode: isSingleUserMode() ? "single-user" : "hosted" };
}
