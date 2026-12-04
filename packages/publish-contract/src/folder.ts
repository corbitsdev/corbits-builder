import {
  BuilderUnavailable,
  type RunHub,
} from "@corbits-builder/plugin/run-hub";

/**
 * Saves a target's publish folder into the app and answers the new version that made, or undefined
 * when the app already held the folder at `version`, the one the publish read. Saving never fails a
 * publish: when the hub refuses, as it does for an action that can write to no folder, or cannot
 * answer, the answer is undefined and the app is published as read.
 */
export async function savedNewVersion(
  hub: Pick<RunHub, "saveFolder">,
  folder: Readonly<Record<string, string>>,
  version: string,
): Promise<string | undefined> {
  try {
    const saved = await hub.saveFolder(folder);
    if ("refused" in saved || saved.version === version) return undefined;
    return saved.version;
  } catch (error) {
    if (error instanceof BuilderUnavailable) return undefined;
    throw error;
  }
}

/**
 * A publish folder's settings file: the opening comment, then each setting as a NAME=value line
 * under its own comment. A publish.sh reads each value literally to the end of its line, so none is
 * quoted.
 */
export function settingsFile(
  opening: string,
  settings: readonly (readonly [name: string, value: string, about: string])[],
): string {
  const comment = (words: string) => words.replace(/^/gm, "# ");
  return `${[
    comment(opening),
    ...settings.map(
      ([name, value, about]) => `${comment(about)}\n${name}=${value}`,
    ),
  ].join("\n\n")}\n`;
}
