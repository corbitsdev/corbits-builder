import type { ReactNode } from "react";
import { ProvidersSection } from "./providers/providers.jsx";
import { useBuilderPreferences } from "./preferences.model.ts";
import {
  BuilderPreferencesView,
  GeneralPreferencesGroup,
} from "./preferences.view.tsx";
import { useProjectPreferences } from "./project-preferences.model.ts";
import { ProjectPreferencesView } from "./project-preferences.view.tsx";
import { usePluginSettings } from "./plugins/plugin-settings.model.ts";
import { PluginSettingsView } from "./plugins/plugin-settings.view.tsx";
import {
  useCollaborators,
  type CollaboratorsProps,
} from "./collaborators/collaborators.model.ts";
import { CollaboratorsView } from "./collaborators/collaborators.view.tsx";
import { useSecretsSection } from "./secrets.model.ts";
import { SecretsSectionView } from "./secrets.view.tsx";
import { useSettings, type SettingsProps } from "./settings.model.ts";
import { SettingsView } from "./settings.view.tsx";

// Settings: Models, Preferences, Plugins, Collaborators, Secrets and About, grouped into tabs.
// The sections that read the server fill the view's slots, so each mounts only while its tab is open.

export function Settings(props: SettingsProps) {
  const view = useSettings(props);
  return (
    <SettingsView
      {...view}
      providers={<ProvidersSection onChanged={props.onChanged} />}
      preferences={(general) => <BuilderPreferencesSection general={general} />}
      collaborators={<Collaborators user={props.user ?? null} />}
      secrets={<Secrets />}
      plugins={<PluginSettings />}
    />
  );
}

// Its own component, so each section reads the server only while its tab is open.
function BuilderPreferencesSection({ general }: { general: ReactNode }) {
  const preferences = useBuilderPreferences();
  const projects = useProjectPreferences();
  return (
    <>
      <GeneralPreferencesGroup {...preferences}>
        {general}
      </GeneralPreferencesGroup>
      <BuilderPreferencesView {...preferences} />
      {projects === null ? null : <ProjectPreferencesView {...projects} />}
    </>
  );
}

function Secrets() {
  return <SecretsSectionView {...useSecretsSection()} />;
}

function Collaborators(props: CollaboratorsProps) {
  return <CollaboratorsView {...useCollaborators(props)} />;
}

function PluginSettings() {
  return <PluginSettingsView {...usePluginSettings()} />;
}
