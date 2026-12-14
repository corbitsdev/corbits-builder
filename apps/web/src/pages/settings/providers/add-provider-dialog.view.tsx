import { DialogFieldLabel } from "@corbits/react-ui/ui/dialog";
import { wording } from "../../../config.ts";
import { Banner, Button, Field } from "../../../components/ui/components.jsx";
import { PasswordInput } from "../../../components/ui/password-input.tsx";
import {
  CustomProviderFormView,
  ProviderDialog,
  ProviderPicker,
} from "./custom-providers.view.tsx";
import type {
  AddProviderDialogViewProps,
  AddProviderStep,
} from "./add-provider-dialog.types.ts";
import styles from "./custom-providers.module.css";

const copy = wording.providers;

function heading(step: AddProviderStep): {
  title: string;
  description: string;
} {
  if (step.kind === "endpoint")
    return { title: copy.custom.addTitle, description: copy.custom.addLead };
  if (step.kind === "pick")
    return { title: copy.dialogTitle, description: copy.dialogLead };
  return {
    title:
      step.provider === null
        ? copy.dialogTitle
        : copy.connectOne(step.provider),
    description: copy.keyLead,
  };
}

function loginSubmitLabel(
  step: AddProviderStep,
): { idle: string; busy: string } | undefined {
  if (step.kind !== "pick" || step.chosenKind !== "login") return undefined;
  return {
    idle: step.chosenLabel ? copy.signInWith(step.chosenLabel) : copy.signIn,
    busy: copy.waiting,
  };
}

function OAuthActionRow({
  slot,
  hint,
  actionLabel,
  variant,
  disabled,
  onClick,
}: {
  slot: string;
  hint: string;
  actionLabel: string;
  variant: "ghost" | "outline";
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <div className={styles.oauthFallback} data-slot={slot}>
      <span className={styles.oauthFallbackHint}>{hint}</span>
      <Button
        variant={variant}
        size="sm"
        disabled={disabled === true}
        onClick={onClick}
      >
        {actionLabel}
      </Button>
    </div>
  );
}

function keyFieldLabel(step: AddProviderStep): string {
  const provider =
    step.kind === "pick"
      ? step.chosenLabel
      : step.kind === "key"
        ? step.provider
        : null;
  return provider ? copy.keyFor(provider) : copy.key;
}

function ApiKeyField({
  label,
  value,
  disabled,
  onChange,
}: {
  label: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <Field>
      <DialogFieldLabel htmlFor="provider-key">{label}</DialogFieldLabel>
      <PasswordInput
        id="provider-key"
        autoComplete="off"
        spellCheck={false}
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </Field>
  );
}

export function AddProviderDialogView(props: AddProviderDialogViewProps) {
  const { open, onOpenChange, fault, step, apiKey, onApiKeyChange, busy } =
    props;
  const isLoginChoice = step.kind === "pick" && step.chosenKind === "login";
  return (
    <ProviderDialog
      open={open}
      onOpenChange={onOpenChange}
      {...heading(step)}
      busy={busy}
      canCancelWhileBusy={props.canCancel}
      ready={props.ready}
      tests={!isLoginChoice}
      submitLabel={loginSubmitLabel(step)}
      onSubmit={props.onSubmit}
      onBack={step.kind === "endpoint" ? step.onBack : undefined}
      wide={step.kind === "endpoint" || step.kind === "pick"}
    >
      {fault === null ? null : <Banner tone="error" title={fault} />}
      {step.kind === "endpoint" && step.notice ? (
        <Banner tone="warning" title={step.notice} />
      ) : null}
      {step.kind === "pick" ? (
        <Field>
          <DialogFieldLabel id="provider-choice-label">
            {copy.provider}
          </DialogFieldLabel>
          <ProviderPicker
            providers={step.choices}
            chosenId={step.chosenId}
            disabled={busy}
            labelledBy="provider-choice-label"
            searchable
            onChoose={step.onChoose}
          />
        </Field>
      ) : null}
      {props.onReopenSignIn ? (
        <OAuthActionRow
          slot="oauth-reopen"
          hint={copy.reopenSignInHint}
          actionLabel={copy.reopenSignIn}
          variant="outline"
          onClick={props.onReopenSignIn}
        />
      ) : null}
      {step.kind === "pick" && step.oauthFallback ? (
        <OAuthActionRow
          slot="oauth-fallback"
          hint={step.oauthFallback.hint}
          actionLabel={step.oauthFallback.actionLabel}
          variant="ghost"
          disabled={busy}
          onClick={step.oauthFallback.onUseApiKey}
        />
      ) : null}
      {step.kind === "endpoint" ? (
        <CustomProviderFormView {...step.form} disabled={busy} />
      ) : isLoginChoice ? null : (
        <ApiKeyField
          label={keyFieldLabel(step)}
          value={apiKey}
          disabled={busy}
          onChange={onApiKeyChange}
        />
      )}
    </ProviderDialog>
  );
}
