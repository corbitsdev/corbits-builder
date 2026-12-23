// The version a build calls itself. A release is built from its tag and says only the version in
// apps/web/package.json. Any other build says how far it is from the last tag and which commit it is
// (`0.4.0-12-g1b8d97ca`, with `-dirty` for uncommitted changes), so a report names the exact code.

/** `git describe --tags --dirty --match v*` for the checkout at `cwd`, or undefined when git cannot say. */
export function describeCheckout(cwd: string): string | undefined {
  const result = Bun.spawnSync(
    ["git", "describe", "--tags", "--dirty", "--match", "v*"],
    { cwd, stdout: "pipe", stderr: "ignore" },
  );
  if (result.exitCode !== 0) return undefined;
  const described = result.stdout.toString().trim();
  return described === "" ? undefined : described;
}

const PAST_TAG = /^v?(.+)-(\d+)-g([0-9a-f]+)(-dirty)?$/;

/**
 * `base` (the manifest's version) when `described` is exactly a tag, otherwise the tag's version, its
 * distance and the commit. Without a description, as in a shallow checkout with no tags, `base`.
 */
export function stampedVersion(
  base: string,
  described: string | undefined,
): string {
  if (described === undefined) return base;
  const past = PAST_TAG.exec(described);
  if (past?.[1] !== undefined)
    return `${past[1]}-${String(past[2])}-g${String(past[3])}${past[4] ?? ""}`;
  return described.endsWith("-dirty") ? `${base}-dirty` : base;
}
