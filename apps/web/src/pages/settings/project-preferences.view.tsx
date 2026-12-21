import type { AppFolderIsolation } from "@corbits-builder/schemas/project";
import {
  Banner,
  BannerAction,
  Button,
  Fault,
  QuietState,
} from "../../components/primitives.tsx";
import { wording } from "../../config.ts";
import type { ProjectPreferencesViewProps } from "./project-preferences.types.ts";
import {
  SettingsRow,
  SettingsRowValue,
  SettingsSelectRow,
} from "./settings-row.tsx";
import { SettingsGroup } from "./settings-section.tsx";

const text = wording.settings.projectPreferences;

const MODES: readonly AppFolderIsolation[] = ["sandbox", "none"];

export function ProjectPreferencesView({
  settings,
  fault,
  onRetryRead,
  saving,
  saveError,
  onChooseRoot,
  onChangeIsolation,
}: ProjectPreferencesViewProps) {
  if (settings === null)
    return (
      <SettingsGroup title={text.title}>
        {fault === null ? (
          <div role="status">
            <QuietState tone="loading">{text.loading}</QuietState>
          </div>
        ) : (
          <Banner tone="error" title={fault}>
            <BannerAction>
              <Button variant="outline" size="sm" onClick={onRetryRead}>
                {wording.action.retry}
              </Button>
            </BannerAction>
          </Banner>
        )}
      </SettingsGroup>
    );
  return (
    <SettingsGroup title={text.title}>
      {saveError === null ? null : <Banner tone="error" title={saveError} />}
      <SettingsRow label={text.root} hint={text.rootHint}>
        <SettingsRowValue face="interface">
          {settings.root}
          {onChooseRoot === null ? null : (
            <Button
              variant="outline"
              size="sm"
              disabled={saving}
              onClick={onChooseRoot}
            >
              {text.chooseRoot}
            </Button>
          )}
        </SettingsRowValue>
      </SettingsRow>
      {settings.refusal === null ? null : <Fault>{settings.refusal}</Fault>}
      <SettingsSelectRow
        id="settings-pref-sandbox"
        name={text.sandbox}
        hint={text.sandboxHints[settings.isolation]}
        values={MODES}
        options={text.sandboxModes}
        value={settings.isolation}
        disabled={saving}
        onChange={onChangeIsolation}
      />
    </SettingsGroup>
  );
}
