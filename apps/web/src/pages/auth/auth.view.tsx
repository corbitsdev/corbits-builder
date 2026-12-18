import { useId, type FormEvent } from "react";
import { AuthLayout, DitherCanvas } from "@corbits/react-ui";
import { PasswordInput } from "@corbits-builder/plugin-ui/password-input";
import { productName, wording } from "../../config.ts";
import { Button, Mark } from "../../components/primitives.tsx";
import type { AuthMode, AuthViewProps } from "./auth.types.ts";
import styles from "./auth.module.css";

const text = wording.auth;

export function AuthView(props: AuthViewProps) {
  const isSignUp = props.mode === "sign-up";

  return (
    <AuthLayout
      brand={
        <>
          <Mark size={22} />
          <span>{productName}</span>
        </>
      }
      panel={<DitherCanvas />}
    >
      <div className={styles.container}>
        <h1 className={styles.heading}>
          {isSignUp ? text.signUpHeading : text.signInHeading}
        </h1>
        {props.error !== null ? (
          <p role="alert" aria-live="assertive" className={styles.error}>
            {props.error}
          </p>
        ) : null}
        <AuthForm {...props} />
        <AuthFooter
          mode={props.mode}
          busy={props.busy}
          onModeChange={props.onModeChange}
        />
      </div>
    </AuthLayout>
  );
}

function AuthTextField({
  label,
  type,
  name,
  autoComplete,
  placeholder,
  value,
  disabled,
  onChange,
}: {
  label: string;
  type: "text" | "email";
  name: string;
  autoComplete: string;
  placeholder: string;
  value: string;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  const id = useId();
  return (
    <div className={styles.field}>
      <label htmlFor={id} className={styles.label}>
        {label}
      </label>
      <input
        id={id}
        type={type}
        name={name}
        autoComplete={autoComplete}
        placeholder={placeholder}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        required
        className={styles.input}
      />
    </div>
  );
}

function AuthForm({
  mode,
  name,
  onNameChange,
  email,
  onEmailChange,
  password,
  onPasswordChange,
  passwordMin,
  busy,
  onSubmit,
}: AuthViewProps) {
  const passwordId = useId();
  const passwordHintId = useId();
  const isSignUp = mode === "sign-up";
  const submitLabel = busy
    ? isSignUp
      ? text.signingUp
      : text.signingIn
    : isSignUp
      ? text.signUpAction
      : text.signInAction;

  const handleSubmit = (event: FormEvent) => {
    event.preventDefault();
    onSubmit();
  };

  return (
    <form className={styles.form} onSubmit={handleSubmit}>
      {isSignUp ? (
        <AuthTextField
          label={text.nameLabel}
          type="text"
          name="name"
          autoComplete="name"
          placeholder={text.namePlaceholder}
          value={name}
          disabled={busy}
          onChange={onNameChange}
        />
      ) : null}
      <AuthTextField
        label={text.emailLabel}
        type="email"
        name="email"
        autoComplete="email"
        placeholder={text.emailPlaceholder}
        value={email}
        disabled={busy}
        onChange={onEmailChange}
      />
      <div className={styles.field}>
        <label htmlFor={passwordId} className={styles.label}>
          {text.passwordLabel}
        </label>
        <PasswordInput
          id={passwordId}
          name="password"
          autoComplete={isSignUp ? "new-password" : "current-password"}
          value={password}
          onChange={(event) => onPasswordChange(event.target.value)}
          disabled={busy}
          required
          aria-describedby={isSignUp ? passwordHintId : undefined}
          className={styles.passwordInput}
        />
        {isSignUp ? (
          <p id={passwordHintId} className={styles.hint}>
            {text.passwordHint(passwordMin)}
          </p>
        ) : null}
      </div>
      <Button type="submit" variant="primary" block loading={busy}>
        {submitLabel}
      </Button>
    </form>
  );
}

function AuthFooter({
  mode,
  busy,
  onModeChange,
}: {
  mode: AuthMode;
  busy: boolean;
  onModeChange: (mode: AuthMode) => void;
}) {
  const isSignUp = mode === "sign-up";
  return (
    <div className={styles.footer}>
      {isSignUp ? (
        <>
          {text.haveAccount}{" "}
          <Button
            variant="link"
            disabled={busy}
            onClick={() => onModeChange("sign-in")}
          >
            {wording.action.signIn}
          </Button>
        </>
      ) : (
        <>
          {text.noAccount}{" "}
          <Button
            variant="link"
            disabled={busy}
            onClick={() => onModeChange("sign-up")}
          >
            {text.createAccount}
          </Button>
        </>
      )}
    </div>
  );
}
