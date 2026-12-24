async function git(args: string[]) {
  const child = Bun.spawn(["git", ...args], { stdout: "pipe", stderr: "pipe" });
  const text = await new Response(child.stdout).text();
  if ((await child.exited) !== 0)
    throw new Error(`git ${args.join(" ")} failed`);
  return text;
}

const lines = (text: string) => text.split("\0").filter(Boolean);

// The files a change touches. CI compares two commits. A local run on a dirty tree compares the
// base with the working tree (staged edits included) and adds files git does not track yet,
// because the run photographs those files too. Renames list both paths.
export async function changedFileList(base: string, workingTree: boolean) {
  const changed = lines(
    await git([
      "diff",
      "--name-only",
      "-z",
      "--no-renames",
      base,
      ...(workingTree ? [] : ["HEAD"]),
    ]),
  );
  const untracked = workingTree
    ? lines(await git(["ls-files", "-z", "--others", "--exclude-standard"]))
    : [];
  return [...new Set([...changed, ...untracked])].sort();
}
