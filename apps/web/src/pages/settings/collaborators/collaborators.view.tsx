import { wording } from "../../../config.ts";
import {
  Banner,
  Button,
  InlineNote,
  QuietSelect,
} from "../../../components/primitives.tsx";
import {
  SettingsInput,
  SettingsRow,
  SettingsRowValue,
} from "../settings-row.tsx";
import { SettingsPage, SettingsSectionBody } from "../settings-section.tsx";
import type { CollaboratorsViewProps } from "./collaborators.types.ts";
import styles from "./collaborators.module.css";

const text = wording.settings.collaborators;

function names(list: readonly string[] | null, none: string): string {
  if (list === null) return "…";
  return list.length > 0 ? list.join(", ") : none;
}

function InviteRow({
  roles,
  email,
  onEmailChange,
  roleId,
  onRoleChange,
  busy,
  canInvite,
  onInvite,
}: Pick<
  CollaboratorsViewProps,
  | "roles"
  | "email"
  | "onEmailChange"
  | "roleId"
  | "onRoleChange"
  | "busy"
  | "canInvite"
  | "onInvite"
>) {
  return (
    <SettingsRow label={text.invite} hint={text.inviteHint}>
      <SettingsRowValue>
        {roles !== null && roles.length > 0 ? (
          <span className={styles.inviteForm}>
            <SettingsInput
              type="email"
              aria-label={text.email}
              placeholder={text.emailPlaceholder}
              value={email}
              disabled={busy}
              onChange={(event) => onEmailChange(event.target.value)}
            />
            <QuietSelect
              aria-label={text.role}
              value={roleId}
              disabled={busy}
              onChange={(event) => onRoleChange(event.target.value)}
            >
              <option value="" disabled>
                {text.chooseRole}
              </option>
              {roles.map((role) => (
                <option key={role.id} value={role.id}>
                  {role.name}
                  {role.description ? ` — ${role.description}` : ""}
                </option>
              ))}
            </QuietSelect>
            <Button
              variant="outline"
              size="sm"
              disabled={busy || !canInvite}
              onClick={onInvite}
            >
              {busy ? text.inviting : text.inviteAction}
            </Button>
          </span>
        ) : (
          text.nothingToInvite
        )}
      </SettingsRowValue>
    </SettingsRow>
  );
}

function OpenInvitationsRow({
  invitations,
  busy,
  onRevoke,
}: Pick<CollaboratorsViewProps, "invitations" | "busy" | "onRevoke">) {
  if (invitations.length === 0) return null;
  return (
    <SettingsRow label={text.open} hint={text.openHint}>
      <SettingsRowValue>
        {invitations.map((invitation) => (
          <span key={invitation.id}>
            <span>
              {invitation.email} · {invitation.expires}
            </span>
            <Button
              variant="outline"
              size="sm"
              disabled={busy}
              onClick={() => onRevoke(invitation.id)}
            >
              {text.revoke}
            </Button>
          </span>
        ))}
      </SettingsRowValue>
    </SettingsRow>
  );
}

export function CollaboratorsView({
  fault,
  notice,
  you,
  yourRoles,
  roles,
  email,
  onEmailChange,
  roleId,
  onRoleChange,
  busy,
  canInvite,
  onInvite,
  invitations,
  onRevoke,
}: CollaboratorsViewProps) {
  return (
    <SettingsPage title={wording.settings.tab.collaborators} lead={text.lead}>
      <SettingsSectionBody>
        {fault ? <Banner tone="error" title={fault} /> : null}
        {notice ? <Banner tone="okay" title={notice} /> : null}
        <SettingsRow
          label={you ? you.name : wording.speaker.you}
          hint={you?.email}
        >
          <SettingsRowValue>{names(yourRoles, text.member)}</SettingsRowValue>
        </SettingsRow>
        <SettingsRow label={text.roles} hint={text.rolesHint}>
          <SettingsRowValue>
            {names(
              roles === null ? null : roles.map((role) => role.name),
              text.noRoles,
            )}
          </SettingsRowValue>
        </SettingsRow>
        <InviteRow
          roles={roles}
          email={email}
          onEmailChange={onEmailChange}
          roleId={roleId}
          onRoleChange={onRoleChange}
          busy={busy}
          canInvite={canInvite}
          onInvite={onInvite}
        />
        <OpenInvitationsRow
          invitations={invitations}
          busy={busy}
          onRevoke={onRevoke}
        />
        <InlineNote>{text.directoryNote}</InlineNote>
      </SettingsSectionBody>
    </SettingsPage>
  );
}
