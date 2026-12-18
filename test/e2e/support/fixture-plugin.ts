import { cp, rm, symlink, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../../..");

/** Where a fixture plugin is installed: a folder of plugins/, so the hub's catalog finds it. */
export const fixturePluginFolder = (name: string) =>
  join(ROOT, "plugins", name);

/**
 * Installs one of the hub's fixture plugins (apps/hub/src/plugins/fixtures/<name>) in plugins/,
 * its manifest changed by `edit` when given. The hub reads plugins once, when its modules load, so
 * this runs before they are imported; the caller removes the folder when it is done.
 */
export async function installFixturePlugin(
  name: string,
  edit?: (manifest: { builder: Record<string, unknown> }) => void,
): Promise<string> {
  const folder = fixturePluginFolder(name);
  await rm(folder, { recursive: true, force: true });
  await cp(join(ROOT, "apps/hub/src/plugins/fixtures", name), folder, {
    recursive: true,
  });
  await symlink(
    join(ROOT, "apps/hub/node_modules"),
    join(folder, "node_modules"),
  );
  if (edit !== undefined) {
    const path = join(folder, "package.json");
    const manifest = await Bun.file(path).json();
    edit(manifest);
    await writeFile(path, JSON.stringify(manifest));
  }
  return folder;
}
