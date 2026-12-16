import { useId, useState, type FormEvent } from "react";
import { Input } from "@corbits/react-ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFieldLabel,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import { PasswordInput } from "@corbits-builder/plugin-ui/password-input";
import { wording } from "../../config.ts";
import {
  Banner,
  Button,
  Field,
  InlineNote,
  QuietState,
} from "../../components/primitives.tsx";
import { ProviderFormBody } from "./providers/provider-form.tsx";
import { SettingsRow, SettingsRowValue } from "./settings-row.tsx";
import type { NewUserSecret, SavedSecret } from "./secrets.types.ts";
import styles from "./secrets.module.css";

const copy = wording.secrets;

const EMPTY_DRAFT: NewUserSecret = {
  name: "",
  description: "",
  value: "",
  allowedHost: "",
  headerName: "",
};

function isValidAllowedHost(raw: string): boolean {
  const trimmed = raw.trim();
  if (trimmed === "" || /\s/.test(trimmed)) return false;
  try {
    const parsed = new URL(
      trimmed.includes("://") ? trimmed : `https://${trimmed}`,
    );
    if (
      parsed.username ||
      parsed.password ||
      parsed.search ||
      parsed.hash ||
      (parsed.pathname !== "/" && parsed.pathname !== "")
    ) {
      return false;
    }
    return parsed.hostname.length > 0;
  } catch {
    return false;
  }
}

const DIALOG_TEXT_FIELDS: readonly {
  key: "name" | "description" | "allowedHost" | "headerName";
  label: string;
  placeholder: string;
  tip?: string;
  hint?: string;
  required?: boolean;
  noSpellCheck?: boolean;
}[] = [
  { key: "name", label: "Name", placeholder: "OpenAI API Key", required: true },
  {
    key: "description",
    label: "Description",
    placeholder: "API key for OpenAI chat completions",
    tip: "Explains what this secret is used for so you and Builder can recognize it without viewing the value.",
  },
  {
    key: "allowedHost",
    label: "Allowed host",
    placeholder: "api.openai.com",
    tip: "Proxy requests are locked to this host so the secret can never be sent elsewhere.",
    hint: copy.allowedHostHint,
    required: true,
    noSpellCheck: true,
  },
  {
    key: "headerName",
    label: "Header name",
    placeholder: "Authorization",
    tip: "HTTP header used when injecting the secret into proxied requests. Defaults to Authorization.",
    noSpellCheck: true,
  },
];

function SecretTextField({
  baseId,
  field,
  value,
  error,
  disabled,
  onChange,
}: {
  baseId: string;
  field: (typeof DIALOG_TEXT_FIELDS)[number];
  value: string;
  error?: string | null | undefined;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = `${baseId}-${field.key}`;
  return (
    <Field>
      <DialogFieldLabel htmlFor={id}>
        {field.label}
        {field.tip ? (
          <>
            {" "}
            <InfoTooltip
              label={field.tip}
              triggerLabel={`About ${field.label}`}
            />
          </>
        ) : null}
      </DialogFieldLabel>
      <Input
        id={id}
        required={field.required}
        autoComplete="off"
        spellCheck={field.noSpellCheck ? false : undefined}
        placeholder={field.placeholder}
        value={value}
        disabled={disabled}
        aria-invalid={error ? true : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? (
        <span role="alert">
          <QuietState tone="error">{error}</QuietState>
        </span>
      ) : field.hint ? (
        <InlineNote>{field.hint}</InlineNote>
      ) : null}
    </Field>
  );
}

function SecretValueField({
  id,
  value,
  disabled,
  onChange,
}: {
  id: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field>
      <DialogFieldLabel htmlFor={id}>Secret value</DialogFieldLabel>
      <PasswordInput
        id={id}
        required
        autoComplete="off"
        spellCheck={false}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

export function AddSecretDialog({
  adding,
  error,
  onSubmit,
  onClose,
}: {
  adding: boolean;
  error: string | null;
  onSubmit: (draft: NewUserSecret) => Promise<void>;
  onClose: () => void;
}) {
  const baseId = useId();
  const [draft, setDraft] = useState<NewUserSecret>(EMPTY_DRAFT);
  const hostTrimmed = draft.allowedHost.trim();
  const hostValid = isValidAllowedHost(draft.allowedHost);
  const hostError =
    hostTrimmed !== "" && !hostValid ? copy.invalidAllowedHost : null;
  const canSubmit =
    !adding && draft.name.trim() !== "" && draft.value !== "" && hostValid;
  const update = (patch: Partial<NewUserSecret>) =>
    setDraft((current) => ({ ...current, ...patch }));
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (canSubmit) void onSubmit(draft);
  };
  const renderField = (field: (typeof DIALOG_TEXT_FIELDS)[number]) => (
    <SecretTextField
      key={field.key}
      baseId={baseId}
      field={field}
      value={draft[field.key]}
      error={field.key === "allowedHost" ? hostError : null}
      disabled={adding}
      onChange={(next) => update({ [field.key]: next })}
    />
  );
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className={styles.dialogContent}>
        <DialogHeader>
          <DialogTitle>Add secret</DialogTitle>
          <DialogDescription>
            Store an encrypted API key or token that Builder can proxy for
            approved live apps.
          </DialogDescription>
        </DialogHeader>
        <form className={styles.dialogForm} onSubmit={submit}>
          <ProviderFormBody>
            {error === null ? null : <Banner tone="error" title={error} />}
            {DIALOG_TEXT_FIELDS.slice(0, 2).map(renderField)}
            <SecretValueField
              id={`${baseId}-value`}
              value={draft.value}
              disabled={adding}
              onChange={(value) => update({ value })}
            />
            {DIALOG_TEXT_FIELDS.slice(2).map(renderField)}
          </ProviderFormBody>
          <DialogFooter className={styles.dialogFooter}>
            <Button variant="ghost" disabled={adding} onClick={onClose}>
              {copy.cancel}
            </Button>
            <Button
              type="submit"
              variant="primary"
              loading={adding}
              disabled={!canSubmit}
            >
              Add secret
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function hint(secret: SavedSecret) {
  const where =
    secret.usedBy === null
      ? [copy.unused]
      : [
          copy.usedBy(secret.usedBy.plugins),
          ...(secret.usedBy.host === null ? [] : [secret.usedBy.host]),
        ];
  const signedIn = secret.signedOut
    ? [copy.signedOut]
    : secret.account === null
      ? []
      : [copy.signedInAs(secret.account)];
  return [...where, ...signedIn].join(" · ");
}

/** The row while its key is being replaced; what is typed stays in this form's state. */
export function ReplaceSecret({
  secret,
  pending,
  refused,
  onSave,
  onCancel,
}: {
  secret: SavedSecret;
  pending: string | null;
  refused: string | null;
  onSave: (key: string) => void;
  onCancel: () => void;
}) {
  const id = useId();
  const [key, setKey] = useState("");
  const saving = pending === secret.id;
  const waiting = pending !== null;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (!waiting) onSave(key.trim());
  };
  return (
    <form onSubmit={submit}>
      <SettingsRow
        label={
          <>
            <label htmlFor={id}>{secret.label}</label>
            <InfoTooltip
              label={copy.secretTip}
              triggerLabel={copy.aboutSecret(secret.label)}
            />
          </>
        }
        hint={[
          hint(secret),
          refused === null ? null : (
            <span key="error" role="alert">
              <QuietState tone="error">{refused}</QuietState>
            </span>
          ),
        ]}
      >
        <SettingsRowValue>
          <PasswordInput
            id={id}
            autoComplete="off"
            spellCheck={false}
            autoFocus
            value={key}
            disabled={waiting}
            onChange={(event) => setKey(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape" && !waiting) onCancel();
            }}
          />
          <Button onClick={onCancel} disabled={waiting}>
            {copy.cancel}
          </Button>
          <Button
            type="submit"
            variant="primary"
            loading={saving}
            disabled={waiting || key.trim() === ""}
          >
            {saving ? copy.saving : copy.save}
          </Button>
        </SettingsRowValue>
      </SettingsRow>
    </form>
  );
}
