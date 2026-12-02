/**
 * Settings: Providers, Profiles, Preferences, Collaborators, Secrets, Account and About, grouped
 * into tabs. The sections that read the hub fill the view's slots, so each
 * mounts only while its tab is open.
 */
import type { ReactNode } from "react";
import { ProvidersSection } from "./providers.jsx";
import { Profiles } from "./profiles.jsx";
import { WorkspaceApprovals } from "./workspace-approvals.tsx";
import { WorkingPreferences } from "./working-preferences.tsx";
import { Collaborators } from "./collaborators.jsx";
import { useSecretsSection } from "./secrets.model.ts";
import { SecretsSectionView } from "./secrets.view.tsx";
import {
  useExportDataDialog,
  useSettings,
  type ExportDataDialogProps,
  type SettingsProps,
} from "./settings.model.ts";
import { ExportDataDialogView, SettingsView } from "./settings.view.tsx";

export function Settings(props: SettingsProps) {
  const { view, workingPreferences, exportDialog } = useSettings(props);
  let exportData: ReactNode = null;
  if (exportDialog !== null)
    exportData = <ExportDataDialog {...exportDialog} />;
  return (
    <SettingsView
      {...view}
      exportDialog={exportData}
      providers={<ProvidersSection onChanged={props.onChanged} />}
      profiles={<Profiles />}
      collaborators={<Collaborators user={props.user ?? null} />}
      secrets={<Secrets />}
      workingPreferences={
        <WorkingPreferences
          {...workingPreferences}
          tab="preferences"
          reviewers={<WorkspaceApprovals />}
        />
      }
      accountPreferences={
        <WorkingPreferences
          {...workingPreferences}
          tab="account"
          reviewers={null}
        />
      }
    />
  );
}

// Its own component, so the choice of projects starts over each time the dialog opens.
function ExportDataDialog(props: ExportDataDialogProps) {
  return <ExportDataDialogView {...useExportDataDialog(props)} />;
}

// Its own component, so the secrets are read only while their tab is open.
function Secrets() {
  return <SecretsSectionView {...useSecretsSection()} />;
}
