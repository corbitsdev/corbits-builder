/**
 * The Collaborators section as it looks: the person signed in and their roles, the roles an
 * invitation can grant, the form that invites someone, and the invitations still open.
 */
import { wording } from "../../config.ts";
import {
  Banner,
  Button,
  InlineNote,
  QuietSelect,
  StateLabel,
} from "../../components.jsx";
import { Section } from "@corbits/react-ui";
import {
  SettingsInput,
  SettingsRow,
  SettingsRowValue,
} from "./settings-row.tsx";
import { SettingsSectionBody } from "./settings-section.tsx";
import styles from "./collaborators.module.css";

const text = wording.settings.collaborators;

export type CollaboratorsViewProps = {
  /** Why the workspace's roles and invitations could not be read. */
  fault: string | null;
  /** The invitation just made: who it is for, their link, and whether an email went out. */
  notice: string | null;
  /** The person signed in; without one the row names them "You". */
  you: { name: string; email: string } | null;
  /** The names of their roles here; null until they are known. */
  yourRoles: readonly string[] | null;
  /** The roles an invitation can grant; null until they are known. */
  roles:
    | readonly { id: string; name: string; description: string | null }[]
    | null;
  /** The invitation being written: who it goes to and the role it grants. */
  email: string;
  onEmailChange: (email: string) => void;
  roleId: string;
  onRoleChange: (roleId: string) => void;
  /** An invitation is being made or revoked; the form and each Revoke wait. */
  busy: boolean;
  /** The invitation has an email and a role, so it can be sent. */
  canInvite: boolean;
  onInvite: () => void;
  /** The invitations nobody has accepted yet. */
  invitations: readonly {
    id: string;
    email: string;
    /** How long the link still works, such as "3 days left". */
    expires: string;
  }[];
  onRevoke: (invitationId: string) => void;
};

function names(list: readonly string[] | null, none: string): string {
  if (list === null) return "…";
  return list.length > 0 ? list.join(", ") : none;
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
    <Section title={text.title} description={text.lead}>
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
                  variant="primary"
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
        {invitations.length > 0 ? (
          <SettingsRow label={text.open} hint={text.openHint}>
            <SettingsRowValue>
              {invitations.map((invitation) => (
                <span key={invitation.id}>
                  <span>
                    {invitation.email} · {invitation.expires}
                  </span>
                  <StateLabel tone="info">{text.pending}</StateLabel>
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => onRevoke(invitation.id)}
                  >
                    {text.revoke}
                  </Button>
                </span>
              ))}
            </SettingsRowValue>
          </SettingsRow>
        ) : null}
        <InlineNote>{text.directoryNote}</InlineNote>
      </SettingsSectionBody>
    </Section>
  );
}
