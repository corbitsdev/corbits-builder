import { wording } from "../../../config.ts";
import { Input, Switch } from "@corbits/react-ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFieldLabel,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { useState } from "react";
import type { Tier } from "@corbits-builder/schemas/models";
import {
  Banner,
  Button,
  Field,
  FieldLine,
  QuietSelect,
  QuietState,
} from "../../../components/primitives.tsx";
import { ProviderFormBody } from "../providers/provider-form.tsx";
import {
  SettingsRow,
  SettingsRowActions,
  SettingsRowValue,
} from "../settings-row.tsx";
import { SettingsGroup, SettingsSectionBody } from "../settings-section.tsx";
import type {
  EditorTier,
  ProfileEditorProps,
  ProfileRow,
  ProfilesViewProps,
} from "./profiles-helpers.ts";
import styles from "./profiles.module.css";

const copy = wording.profiles;
// The value of each tier select's disabled placeholder, which shows until a choice is made.
const CHOOSE = "";

function profileSubtitle(profile: ProfileRow) {
  if (!profile.runnable) return copy.unavailable;
  return profile.own ? copy.yours : profile.hint;
}

function ProfileDetailSection({ profile }: { profile: ProfileRow }) {
  return (
    <SettingsGroup title={copy.detail(profile.label)}>
      <SettingsSectionBody>
        {profile.tiers.map((tier) => (
          <SettingsRow
            key={tier.id}
            label={copy.tier(tier.id)}
            hint={copy.usedBy(tier.roles)}
          >
            <SettingsRowValue>
              {copy.binding(tier.model, tier.provider, tier.effort)}
            </SettingsRowValue>
          </SettingsRow>
        ))}
      </SettingsSectionBody>
    </SettingsGroup>
  );
}

export function ProfilesView({
  profilesFault,
  choiceFault,
  list,
  editor,
}: ProfilesViewProps) {
  const [viewing, setViewing] = useState<string | null>(null);
  if (list === null)
    return (
      <SettingsGroup title={copy.section} lead={copy.lead}>
        <SettingsSectionBody>
          {profilesFault ? <Banner tone="error" title={profilesFault} /> : null}
          {choiceFault ? <Banner tone="error" title={choiceFault} /> : null}
        </SettingsSectionBody>
      </SettingsGroup>
    );

  const { profiles, notice, busy, onNew, onEdit, onDelete, onUse } = list;
  const viewed =
    profiles.find((profile) => profile.id === viewing) ??
    profiles.find((profile) => profile.active);

  return (
    <>
      <SettingsGroup
        title={copy.section}
        lead={copy.lead}
        actions={
          <Button variant="outline" size="sm" onClick={onNew}>
            {copy.newProfile}
          </Button>
        }
      >
        <SettingsSectionBody>
          {notice ? <Banner title={notice} /> : null}
          {profiles.map((profile) => (
            <SettingsRow
              key={profile.id}
              label={profile.label}
              hint={profileSubtitle(profile)}
            >
              <SettingsRowValue>
                {profile.id === viewed?.id ? null : (
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => setViewing(profile.id)}
                  >
                    {copy.show}
                  </Button>
                )}
                {profile.active ? (
                  <QuietState tone="success">{copy.active}</QuietState>
                ) : null}
                {!profile.active && profile.runnable ? (
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={() => onUse(profile.id)}
                  >
                    {copy.use}
                  </Button>
                ) : null}
                {profile.own ? (
                  <SettingsRowActions
                    label={copy.options(profile.label)}
                    editLabel={copy.edit}
                    dangerLabel={copy.delete}
                    confirmLabel={copy.confirmDelete}
                    editable
                    busy={busy}
                    onEdit={() => onEdit(profile.id)}
                    onConfirm={() => onDelete(profile.id)}
                  />
                ) : null}
              </SettingsRowValue>
            </SettingsRow>
          ))}
          {choiceFault ? <Banner tone="error" title={choiceFault} /> : null}
        </SettingsSectionBody>
      </SettingsGroup>
      {viewed ? <ProfileDetailSection profile={viewed} /> : null}
      {editor ? <ProfileEditor {...editor} /> : null}
    </>
  );
}

function TierFieldset({
  tier,
  saving,
  onProviderChange,
  onModelChange,
  onEffortChange,
}: {
  tier: EditorTier;
  saving: boolean;
  onProviderChange: (tier: Tier, provider: string) => void;
  onModelChange: (tier: Tier, model: string) => void;
  onEffortChange: (tier: Tier, effort: string) => void;
}) {
  return (
    <fieldset className={styles.role} disabled={saving}>
      <legend>
        <DialogFieldLabel>{copy.tier(tier.id)}</DialogFieldLabel>
      </legend>
      <QuietSelect
        aria-label={copy.provider(copy.tier(tier.id))}
        value={tier.provider ?? CHOOSE}
        onChange={(event) => onProviderChange(tier.id, event.target.value)}
      >
        <option value={CHOOSE} disabled>
          {copy.choose}
        </option>
        {tier.providers.map((provider) => (
          <option
            key={provider.id}
            value={provider.id}
            disabled={!provider.connected}
          >
            {provider.connected
              ? provider.label
              : copy.unavailableOption(provider.label)}
          </option>
        ))}
      </QuietSelect>
      <QuietSelect
        aria-label={copy.model(copy.tier(tier.id))}
        value={tier.model ?? CHOOSE}
        disabled={tier.models === null}
        onChange={(event) => onModelChange(tier.id, event.target.value)}
      >
        <option value={CHOOSE} disabled>
          {copy.choose}
        </option>
        {tier.models?.map((model) => (
          <option key={model.id} value={model.id}>
            {model.label}
          </option>
        ))}
      </QuietSelect>
      {tier.efforts.length > 0 && (
        <QuietSelect
          aria-label={copy.effort(copy.tier(tier.id))}
          value={tier.effort ?? CHOOSE}
          onChange={(event) => onEffortChange(tier.id, event.target.value)}
        >
          <option value={CHOOSE} disabled>
            {copy.choose}
          </option>
          {tier.efforts.map((effort) => (
            <option key={effort.id} value={effort.id}>
              {copy.effortOption(effort.label)}
            </option>
          ))}
        </QuietSelect>
      )}
    </fieldset>
  );
}

function ProfileNameFields({
  mode,
  startFrom,
  onStartFrom,
  name,
  onNameChange,
  saving,
}: Pick<
  ProfileEditorProps,
  "mode" | "startFrom" | "onStartFrom" | "name" | "onNameChange" | "saving"
>) {
  return (
    <>
      {mode === "new" ? (
        <Field>
          <DialogFieldLabel htmlFor="profile-start">
            {copy.startFrom}
          </DialogFieldLabel>
          <QuietSelect
            id="profile-start"
            defaultValue=""
            disabled={saving}
            onChange={(event) => onStartFrom(event.target.value)}
          >
            <option value="">{copy.blank}</option>
            {startFrom.map((profile) => (
              <option key={profile.id} value={profile.id}>
                {profile.label}
              </option>
            ))}
          </QuietSelect>
        </Field>
      ) : null}
      <Field>
        <DialogFieldLabel htmlFor="profile-name">{copy.name}</DialogFieldLabel>
        <Input
          id="profile-name"
          autoComplete="off"
          value={name}
          disabled={saving}
          onChange={(event) => onNameChange(event.target.value)}
        />
      </Field>
    </>
  );
}

/** The four tiers of one profile; a new one starts blank or from any existing profile. */
function ProfileEditor(props: ProfileEditorProps) {
  const {
    mode,
    tiers,
    onProviderChange,
    onModelChange,
    onEffortChange,
    replacing,
    makeDefault,
    onMakeDefaultChange,
    saving,
    error,
    canSave,
    onSave,
    onCancel,
  } = props;
  return (
    <Dialog
      open
      onOpenChange={(open) => (open || saving ? undefined : onCancel())}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {mode === "new" ? copy.newProfile : copy.editProfile}
          </DialogTitle>
          <DialogDescription>{copy.editorLead}</DialogDescription>
        </DialogHeader>
        <form
          onSubmit={(event) => {
            event.preventDefault();
            onSave();
          }}
        >
          <ProviderFormBody>
            {error !== null && <Banner tone="error" title={error} />}
            <ProfileNameFields {...props} />
            {tiers.map((tier) => (
              <TierFieldset
                key={tier.id}
                tier={tier}
                saving={saving}
                onProviderChange={onProviderChange}
                onModelChange={onModelChange}
                onEffortChange={onEffortChange}
              />
            ))}
            {replacing ? (
              <FieldLine>
                <DialogFieldLabel htmlFor="profile-replace-default">
                  {copy.replaceDefault(replacing)}
                </DialogFieldLabel>
                <Switch
                  id="profile-replace-default"
                  checked={makeDefault}
                  disabled={saving}
                  onCheckedChange={onMakeDefaultChange}
                />
              </FieldLine>
            ) : null}
          </ProviderFormBody>
          <DialogFooter>
            <Button variant="ghost" disabled={saving} onClick={onCancel}>
              {wording.action.cancel}
            </Button>
            <Button
              variant="primary"
              type="submit"
              loading={saving}
              disabled={!canSave}
            >
              {copy.save}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
