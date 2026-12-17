export async function git(cwd: string, args: string[]) {
  const child = Bun.spawn(["git", ...args], {
    cwd,
    stdout: "pipe",
    stderr: "pipe",
  });
  const text = await new Response(child.stdout).text();
  if ((await child.exited) !== 0)
    throw new Error(`git ${args.join(" ")} failed`);
  return text;
}

export const lines = (text: string, separator = "\0") =>
  text.split(separator).filter(Boolean);

// The files a change touches, for choosing stories. CI compares two commits. A local run on a
// dirty tree compares the base with the working tree (staged edits included) and adds files git
// does not track yet, because it photographs those files too.
export async function changedFileList(
  cwd: string,
  base: string,
  workingTree: boolean,
) {
  const changed = lines(
    await git(cwd, [
      "diff",
      "--name-only",
      "-z",
      "--no-renames",
      base,
      ...(workingTree ? [] : ["HEAD"]),
    ]),
  );
  const untracked = workingTree
    ? lines(
        await git(cwd, ["ls-files", "-z", "--others", "--exclude-standard"]),
      )
    : [];
  return [...new Set([...changed, ...untracked])].sort();
}

// True when the working tree has staged, unstaged or untracked changes.
export async function isDirty(cwd: string) {
  return (await git(cwd, ["status", "--porcelain"])).trim() !== "";
}
