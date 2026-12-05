import { ProvidersSection } from "./providers.jsx";
import { Profiles } from "./profiles.jsx";
import { WorkingPreferences } from "./working-preferences.tsx";
import { usePluginSettings } from "./plugin-settings.model.ts";
import { PluginSettingsView } from "./plugin-settings.view.tsx";
import { Collaborators } from "./collaborators.jsx";
import { useSecretsSection } from "./secrets.model.ts";
import { SecretsSectionView } from "./secrets.view.tsx";
import { useSettings, type SettingsProps } from "./settings.model.ts";
import { SettingsView } from "./settings.view.tsx";

// Settings: Providers, Profiles, Preferences, Plugins, Collaborators, Secrets and About, grouped into tabs.
// The sections that read the hub fill the view's slots, so each mounts only while its tab is open.

export function Settings(props: SettingsProps) {
  const { view, workingPreferences } = useSettings(props);
  return (
    <SettingsView
      {...view}
      providers={<ProvidersSection onChanged={props.onChanged} />}
      profiles={<Profiles />}
      collaborators={<Collaborators user={props.user ?? null} />}
      secrets={<Secrets />}
      workingPreferences={<WorkingPreferences {...workingPreferences} />}
      plugins={<PluginSettings />}
    />
  );
}

// Its own component, so each section reads the hub only while its tab is open.
function Secrets() {
  return <SecretsSectionView {...useSecretsSection()} />;
}

function PluginSettings() {
  return <PluginSettingsView {...usePluginSettings()} />;
}
