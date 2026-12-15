import { useId, useState, type FormEvent } from "react";
import { Button } from "@corbits/react-ui";
import type { HttpCredentialDeclaration } from "@corbits-builder/plugin";
import { ChoiceSegments } from "./choice-segments.tsx";
import { PasswordInput } from "./password-input.tsx";
import type { Credentials } from "./screen.ts";
import form from "./form.module.css";
import { text as kit } from "./text.ts";
import styles from "./credential-form.module.css";

const text = kit.credentialForm;

export type CredentialFormProps = {
  /** The credential's name as its plugin declares it. */
  name: string;
  declaration: HttpCredentialDeclaration;
  /** The host's supply, which saves the key in the project or the workspace. */
  credentials: Credentials;
  /** What the person does, as the field's label: "Paste an API token from…". */
  label: string;
  /** How to get the key, under the field. */
  help?: string | undefined;
  onSaved: () => void;
};

type Scope = "project" | "workspace";

const SCOPES: readonly { id: Scope; label: string }[] = [
  { id: "project", label: text.scopes.project },
  { id: "workspace", label: text.scopes.workspace },
];

function ScopeSaveRow({
  id,
  scope,
  saving,
  empty,
  onScope,
}: {
  id: string;
  scope: Scope;
  saving: boolean;
  empty: boolean;
  onScope: (scope: Scope) => void;
}) {
  return (
    <div className={styles.save}>
      <label htmlFor={`${id}-scope`} className={styles.label}>
        {text.scope}
      </label>
      <ChoiceSegments
        id={`${id}-scope`}
        label={text.scope}
        options={SCOPES}
        choice={scope}
        onChoose={(option) => {
          const picked = SCOPES.find((entry) => entry.id === option);
          if (picked) onScope(picked.id);
        }}
      />
      <Button type="submit" className={styles.submit} disabled={empty}>
        {saving ? text.saving : text.save}
      </Button>
    </div>
  );
}

export function CredentialForm({
  name,
  declaration,
  credentials,
  label,
  help,
  onSaved,
}: CredentialFormProps) {
  const id = useId();
  const [key, setKey] = useState("");
  const [scope, setScope] = useState<Scope>("project");
  const [saving, setSaving] = useState(false);
  const [fault, setFault] = useState<string>();

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setFault(undefined);
    try {
      await credentials.apiKey.save(scope, name, declaration, key);
      onSaved();
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause;
      setFault(text.refused(cause.message));
    } finally {
      setSaving(false);
    }
  };

  return (
    <form
      className={form.form}
      data-slot="credential-form"
      aria-busy={saving}
      noValidate
      onSubmit={(event) => void submit(event)}
    >
      {/* One group: the key, how to get it, why saving it failed, and where to keep it. */}
      <fieldset className={`${form.fields} ${form.group}`} disabled={saving}>
        <label htmlFor={id} className={styles.lead}>
          {label}
        </label>
        <PasswordInput
          id={id}
          aria-describedby={help === undefined ? undefined : `${id}-help`}
          value={key}
          // A key, not a sign-in: the browser must not fill a saved sign-in password here.
          autoComplete="new-password"
          spellCheck={false}
          showLabel={text.show}
          hideLabel={text.hide}
          onChange={(event) => setKey(event.target.value)}
        />
        {help === undefined ? null : (
          <p id={`${id}-help`} className={form.hint}>
            {help}
          </p>
        )}
        {fault === undefined ? null : (
          <p className={form.fault} role="alert">
            {fault}
          </p>
        )}
        {/* Where the key is kept, and the button that keeps it there, read as one line. */}
        <ScopeSaveRow
          id={id}
          scope={scope}
          saving={saving}
          empty={key.trim() === ""}
          onScope={setScope}
        />
      </fieldset>
    </form>
  );
}
