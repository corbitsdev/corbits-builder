// Capture the current working tree against its merge base with a base branch, as CI does.
// Usage: bun scripts/visual/local.ts [BASE_REF] [--workers=N]   (default origin/main)
import { rm } from "node:fs/promises";
import { changedFileList } from "./worktree.ts";

const args = process.argv.slice(2);
const flags = args.filter((arg) => arg.startsWith("--"));
const baseRef = args.find((arg) => !arg.startsWith("--")) ?? "origin/main";
const base = ".tmp/visual-base";
const output = "test-results/visual";

async function sh(command: string[], options: { cwd?: string } = {}) {
  const child = Bun.spawn(command, {
    ...(options.cwd ? { cwd: options.cwd } : {}),
    stdout: "inherit",
    stderr: "inherit",
  });
  if ((await child.exited) !== 0)
    throw new Error(`Failed: ${command.join(" ")}`);
}

async function out(command: string[]) {
  const child = Bun.spawn(command, { stdout: "pipe", stderr: "inherit" });
  const text = await new Response(child.stdout).text();
  if ((await child.exited) !== 0)
    throw new Error(`Failed: ${command.join(" ")}`);
  return text.trim();
}

const head = await out(["git", "rev-parse", "HEAD"]);
const mergeBase = await out(["git", "merge-base", baseRef, "HEAD"]);
// A dirty tree is photographed as it is. The report warns and labels the run with HEAD.
const workingTree = (await out(["git", "status", "--porcelain"])) !== "";
if (workingTree)
  console.log(
    "Staged and uncommitted changes are included, and the report says so.",
  );
console.log(`Base: ${mergeBase} (merge base with ${baseRef})\nHead: ${head}`);

await sh(["git", "worktree", "prune"]);
await rm(base, { recursive: true, force: true });
await sh(["git", "worktree", "add", "--detach", base, mergeBase]);
try {
  await sh(["bun", "install", "--frozen-lockfile"], { cwd: base });
  await sh(["bun", "run", "--cwd", `${base}/apps/web`, "build-storybook"]);
  await sh(["bun", "run", "--cwd", "apps/web", "build-storybook"]);
  await sh(["bunx", "--no-install", "playwright", "install", "chromium"]);
  await rm(output, { recursive: true, force: true });
  const changedList = ".tmp/visual-changed-files.txt";
  await Bun.write(
    changedList,
    (await changedFileList(mergeBase, workingTree)).join("\0"),
  );
  await sh([
    "bun",
    "scripts/visual/capture.ts",
    `${base}/apps/web/storybook-static`,
    "apps/web/storybook-static",
    output,
    mergeBase,
    head,
    changedList,
    ...flags,
    ...(workingTree ? ["--working-tree"] : []),
  ]);
  console.log(`Open ${output}/report.html`);
} finally {
  await sh(["git", "worktree", "remove", "--force", base]);
}
