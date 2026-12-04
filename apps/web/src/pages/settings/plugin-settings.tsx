import { usePluginSettings } from "./plugin-settings.model.ts";
import { PluginSettingsView } from "./plugin-settings.view.tsx";

/** Each installed plugin's settings for the workspace, saved as each change is made. */
export function PluginSettings({ focus }: { focus: string | undefined }) {
  return <PluginSettingsView {...usePluginSettings()} focus={focus} />;
}
