// Capture the current working tree against its merge base with a base branch, as CI does.
// Usage: bun scripts/visual/local.ts [BASE_REF]   (default origin/main)
import { rm } from "node:fs/promises";
import { changedFileList, isDirty } from "./worktree.ts";

const args = process.argv.slice(2);
// Flags such as --variants=desktop-light and --workers=2 go to the capture step.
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

// The branch's open pull request, if there is one; a branch without one is reported without it.
async function pullRequestUrl() {
  try {
    const child = Bun.spawn(
      ["gh", "pr", "view", "--json", "url", "-q", ".url"],
      {
        stdout: "pipe",
        stderr: "ignore",
      },
    );
    const url = (await new Response(child.stdout).text()).trim();
    return (await child.exited) === 0 && url ? url : undefined;
  } catch {
    return undefined;
  }
}

const head = await out(["git", "rev-parse", "HEAD"]);
const mergeBase = await out(["git", "merge-base", baseRef, "HEAD"]);
// A dirty tree is photographed as it is, so story selection and the removed-screen check read
// the same files: staged, unstaged and untracked. The report warns, and labels the run with HEAD.
const workingTree = await isDirty(".");
if (workingTree)
  console.log(
    "Staged and uncommitted changes are included, and the report says so.",
  );
console.log(`Base: ${mergeBase} (merge base with ${baseRef})\nHead: ${head}`);

const pullUrl = await pullRequestUrl();
if (pullUrl) console.log(`Pull request: ${pullUrl}`);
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
    (await changedFileList(".", mergeBase, workingTree)).join("\n"),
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
    ...(pullUrl ? [`--pr-url=${pullUrl}`] : []),
  ]);
  console.log(`Open ${output}/report.html`);
} finally {
  await sh(["git", "worktree", "remove", "--force", base]);
}
