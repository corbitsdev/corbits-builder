import { cp, rm, symlink } from "node:fs/promises";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dir, "../../..");

export const PANEL_FOLDER = join(ROOT, "plugins", "panel");

// The hub reads plugins once at load, so the fixture is installed before it is imported.
await rm(PANEL_FOLDER, { recursive: true, force: true });
await cp(join(ROOT, "apps/hub/src/plugins/fixtures/panel"), PANEL_FOLDER, {
  recursive: true,
});
await symlink(
  join(ROOT, "apps/hub/node_modules"),
  join(PANEL_FOLDER, "node_modules"),
);
