import { clsx } from "clsx";
import { useState } from "react";
import { Badge, EmptyState } from "@corbits/react-ui";
import { Plus } from "lucide-react";
import { wording } from "../../config.ts";
import {
  Banner,
  Button,
  QuietState,
  uiIconClass,
} from "../../components/primitives.tsx";
import { AddSecretDialog, ReplaceSecret } from "./secrets-dialogs.tsx";
import { SettingsRowActions } from "./settings-row.tsx";
import { SettingsPage, SettingsSectionBody } from "./settings-section.tsx";
import {
  DEFAULT_SECRET_HEADER,
  type SavedSecret,
  type SecretGroup,
  type SecretsSectionViewProps,
  type UserSecret,
} from "./secrets.types.ts";
import table from "./settings-table.module.css";
import styles from "./secrets.module.css";

const copy = wording.secrets;

type PluginEntry = {
  secret: SavedSecret;
  project: string | null;
};

function flattenPluginSecrets(groups: readonly SecretGroup[]): PluginEntry[] {
  return groups.flatMap((group) =>
    group.secrets.map((secret) => ({ secret, project: group.project })),
  );
}

function uniqueFaults(a: string | null, b: string | null): string[] {
  return [a, b].filter(
    (message, index, all): message is string =>
      message !== null && all.indexOf(message) === index,
  );
}

export function SecretsSectionView({
  userSecrets,
  canManage = false,
  loading,
  fault,
  groups,
  pending,
  replacing,
  onReplacing,
  onReplace,
  onRevoke,
}: SecretsSectionViewProps) {
  const [returnTo, setReturnTo] = useState<string | null>(null);
  const [dialogOpen, setDialogOpen] = useState(false);

  const pluginEntries = flattenPluginSecrets(groups);
  const totalCount = userSecrets.items.length + pluginEntries.length;
  const isLoading = userSecrets.loading || loading;
  const faults = uniqueFaults(userSecrets.fault, fault);
  const empty = !isLoading && faults.length === 0 && totalCount === 0;

  const openDialog = () => {
    userSecrets.onClearAddError();
    setDialogOpen(true);
  };
  const closeDialog = () => {
    if (userSecrets.adding) return;
    userSecrets.onClearAddError();
    setDialogOpen(false);
  };

  return (
    <SettingsPage
      title={wording.settings.tab.secrets}
      lead={copy.lead}
      actions={
        canManage ? (
          <Button variant="outline" size="sm" onClick={openDialog}>
            <Plus aria-hidden="true" className={uiIconClass} />
            {copy.add}
          </Button>
        ) : undefined
      }
    >
      <SettingsSectionBody>
        {canManage || loading ? null : (
          <Banner tone="warning" title={copy.memberReadOnly} />
        )}
        {isLoading && totalCount === 0 ? (
          <div role="status">
            <QuietState tone="loading">{copy.loading}</QuietState>
          </div>
        ) : null}
        {faults.map((message) => (
          <Banner key={message} tone="error" title={message} />
        ))}
        {empty ? (
          <EmptyState title={copy.none} description={copy.noneHint} />
        ) : null}
        {totalCount > 0 ? (
          <SecretsTable
            canManage={canManage}
            userItems={userSecrets.items}
            deletingId={userSecrets.deletingId}
            onDeleteUser={userSecrets.onDelete}
            pluginEntries={pluginEntries}
            pending={pending}
            replacing={replacing}
            returnTo={returnTo}
            onStartReplace={(id) => {
              setReturnTo(id);
              onReplacing(id);
            }}
            onCancelReplace={() => onReplacing(null)}
            onReplace={onReplace}
            onRevoke={onRevoke}
          />
        ) : null}
      </SettingsSectionBody>
      {dialogOpen && canManage ? (
        <AddSecretDialog
          adding={userSecrets.adding}
          error={userSecrets.addError}
          onSubmit={async (draft) => {
            if (await userSecrets.onAdd(draft)) setDialogOpen(false);
          }}
          onClose={closeDialog}
        />
      ) : null}
    </SettingsPage>
  );
}

function SecretsTable({
  canManage,
  userItems,
  deletingId,
  onDeleteUser,
  pluginEntries,
  pending,
  replacing,
  returnTo,
  onStartReplace,
  onCancelReplace,
  onReplace,
  onRevoke,
}: {
  canManage: boolean;
  userItems: readonly UserSecret[];
  deletingId: string | null;
  onDeleteUser: (id: string) => void;
  pluginEntries: readonly PluginEntry[];
  pending: string | null;
  replacing: { id: string; refused: string | null } | null;
  returnTo: string | null;
  onStartReplace: (id: string) => void;
  onCancelReplace: () => void;
  onReplace: (id: string, key: string) => void;
  onRevoke: (id: string) => void;
}) {
  return (
    <div className={table.tableWrap}>
      <table className={table.table} aria-label={wording.settings.tab.secrets}>
        <thead>
          <tr>
            <th scope="col">{copy.nameColumn}</th>
            <th scope="col">{copy.tagColumn}</th>
            <th scope="col">{copy.scopeColumn}</th>
            <th scope="col" className={table.alignEnd}>
              {copy.actionsColumn}
            </th>
          </tr>
        </thead>
        <tbody>
          {userItems.map((secret) => (
            <UserSecretTableRow
              key={secret.id}
              secret={secret}
              canManage={canManage}
              deletingId={deletingId}
              onDelete={onDeleteUser}
            />
          ))}
          {pluginEntries.map(({ secret, project }) =>
            canManage && replacing?.id === secret.id ? (
              <tr key={secret.id} className={styles.replaceRow}>
                <td colSpan={4}>
                  <ReplaceSecret
                    secret={secret}
                    pending={pending}
                    refused={replacing.refused}
                    onSave={(key) => onReplace(secret.id, key)}
                    onCancel={onCancelReplace}
                  />
                </td>
              </tr>
            ) : (
              <PluginSecretTableRow
                key={secret.id}
                secret={secret}
                project={project}
                canManage={canManage}
                pending={pending}
                autoFocus={returnTo === secret.id}
                onStartReplace={() => onStartReplace(secret.id)}
                onRevoke={() => onRevoke(secret.id)}
              />
            ),
          )}
        </tbody>
      </table>
    </div>
  );
}

function userSecretDescription(secret: UserSecret): string | null {
  const parts = [
    secret.description,
    secret.headerName !== DEFAULT_SECRET_HEADER
      ? copy.header(secret.headerName)
      : "",
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

function UserSecretTableRow({
  secret,
  canManage,
  deletingId,
  onDelete,
}: {
  secret: UserSecret;
  canManage: boolean;
  deletingId: string | null;
  onDelete: (id: string) => void;
}) {
  const description = userSecretDescription(secret);
  const host = secret.allowedHost?.trim() ?? "";
  return (
    <tr className={table.tableRow}>
      <td className={styles.nameCell}>
        <span className={table.name}>{secret.name}</span>
        {description !== null ? (
          <p className={table.description}>{description}</p>
        ) : null}
      </td>
      <td className={styles.tagCell}>
        <Badge tone="neutral">{copy.appTag}</Badge>
      </td>
      <td className={styles.scopeCell}>
        {host !== "" ? (
          <code className={styles.hostCode}>{host}</code>
        ) : (
          <span>{copy.noHostConfigured}</span>
        )}
      </td>
      <td className={clsx(table.alignEnd, styles.actionsCell)}>
        {canManage ? (
          <div className={styles.actionsInner}>
            <SettingsRowActions
              label={copy.options(secret.name)}
              editLabel=""
              dangerLabel={copy.delete}
              confirmLabel={copy.confirmDelete}
              editable={false}
              busy={deletingId !== null}
              onConfirm={() => onDelete(secret.id)}
            />
          </div>
        ) : null}
      </td>
    </tr>
  );
}

function pluginSecretDescription(
  secret: SavedSecret,
  project: string | null,
): string | null {
  const parts: string[] = [];
  if (project !== null) parts.push(copy.project(project));
  if (secret.account !== null && !secret.signedOut) {
    parts.push(copy.signedInAs(secret.account));
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

function confirmLabel(secret: SavedSecret) {
  if (secret.kind === "signedIn") return copy.confirmDisconnect;
  if (secret.kind === "provisioned") return copy.confirmRevokeServer;
  return copy.confirmRevoke;
}

function PluginSecretTableRow({
  secret,
  project,
  canManage,
  pending,
  autoFocus,
  onStartReplace,
  onRevoke,
}: {
  secret: SavedSecret;
  project: string | null;
  canManage: boolean;
  pending: string | null;
  autoFocus: boolean;
  onStartReplace: () => void;
  onRevoke: () => void;
}) {
  const description = pluginSecretDescription(secret, project);
  const tags =
    secret.usedBy !== null && secret.usedBy.plugins.length > 0
      ? secret.usedBy.plugins
      : [copy.unused];
  const host = secret.usedBy?.host ?? null;

  return (
    <tr className={table.tableRow}>
      <td className={styles.nameCell}>
        <span className={table.name}>{secret.label}</span>
        {description !== null ? (
          <p className={table.description}>{description}</p>
        ) : null}
      </td>
      <td className={styles.tagCell}>
        <span className={styles.tagList}>
          {tags.map((tag) => (
            <Badge key={tag} tone="neutral">
              {tag}
            </Badge>
          ))}
        </span>
      </td>
      <td className={styles.scopeCell}>
        <div className={styles.scopeStack}>
          {host !== null ? (
            <code className={styles.hostCode}>{host}</code>
          ) : null}
          {secret.signedOut ? (
            <QuietState tone="warning">{copy.signedOut}</QuietState>
          ) : host === null ? (
            <span>{project ?? copy.workspace}</span>
          ) : null}
        </div>
      </td>
      <td className={clsx(table.alignEnd, styles.actionsCell)}>
        {canManage ? (
          <div className={styles.actionsInner}>
            <SettingsRowActions
              label={copy.options(secret.label)}
              editLabel={copy.replace}
              dangerLabel={
                secret.kind === "signedIn" ? copy.disconnect : copy.revoke
              }
              confirmLabel={confirmLabel(secret)}
              editable={secret.replaceable}
              busy={pending !== null}
              autoFocus={autoFocus}
              onEdit={secret.replaceable ? onStartReplace : undefined}
              onConfirm={onRevoke}
            />
          </div>
        ) : null}
      </td>
    </tr>
  );
}
