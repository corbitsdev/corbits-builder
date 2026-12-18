import { installFixturePlugin } from "./fixture-plugin.ts";

// The hub reads plugins once at load, so the fixture is installed before it is imported.
export const PANEL_FOLDER = await installFixturePlugin("panel");
