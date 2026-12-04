import { isDeepStrictEqual } from "node:util";
import {
  describeSettings,
  invalidSettings,
  settingIssues,
  type Settings,
} from "@corbits-builder/plugin-host/settings";
import {
  ownValue,
  type PluginSettingsList,
} from "@corbits-builder/schemas/plugin-settings";
import type {
  PluginsField,
  SettingsSave,
} from "@corbits-builder/schemas/settings";
import { ProjectError } from "../projects/errors.ts";
import { savedPlugin } from "./policy.ts";

type Saved = typeof PluginsField.infer;
type PluginsSave = NonNullable<SettingsSave["fields"]["plugins"]>;

/** What Settings shows: each plugin's declared settings with what is saved and what no longer fits. */
export function listPluginSettings(
  declared: ReadonlyMap<string, Settings>,
  saved: Saved,
): PluginSettingsList {
  const plugins = [];
  for (const [plugin, settings] of declared) {
    const row = savedPlugin(saved, plugin);
    plugins.push(
      Object.assign(describeSettings(plugin, settings), {
        saved: row,
        invalid: invalidSettings(settings, row.value),
      }),
    );
  }
  return { plugins };
}

/** An unchanged key passes, so a value the plugin no longer accepts stays until replaced. */
export function checkPluginSave(
  declared: ReadonlyMap<string, Settings>,
  saved: Saved,
  save: PluginsSave,
) {
  for (const [plugin, change] of Object.entries(save)) {
    const settings = declared.get(plugin);
    if (settings === undefined)
      throw new ProjectError(400, "unknown_plugin_settings", { plugin });
    const before = savedPlugin(saved, plugin).value;
    for (const [key, value] of Object.entries(change.value)) {
      if (before !== null && isDeepStrictEqual(ownValue(before, key), value))
        continue;
      const problems = settingIssues(settings, key, value);
      if (problems.length > 0)
        throw new ProjectError(400, "invalid_plugin_setting", {
          plugin,
          key,
          problems,
        });
    }
  }
}
