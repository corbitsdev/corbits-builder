import { useId, type ReactNode } from "react";
import { Button, ConfirmButton } from "@corbits/react-ui";
import form from "./form.module.css";
import { text as kit } from "./text.ts";
import styles from "./sign-in-form.module.css";

const text = kit.signInForm;

/** What the form shows: reading the saved sign-in, no sign-in saved (or the provider stopped
 * accepting it), the person signing in on the provider's tab, or a saved sign-in. */
export type SignInStage =
  | { step: "reading" }
  | {
      step: "signedOut";
      /** A saved sign-in the provider no longer accepts. */
      lapsed: boolean;
      onSignIn: () => void;
      starting: boolean;
    }
  | { step: "waiting"; url: string; onCancel: () => void }
  | {
      step: "signedIn";
      account: string | undefined;
      onUse: () => void;
      onSignInAgain: () => void;
      onDisconnect: () => void;
      starting: boolean;
      disconnecting: boolean;
    };

export type SignInFormViewProps = {
  /** What the credential is for, as its plugin declares it: the form's name. */
  about: string;
  stage: SignInStage;
  /** What the person should know before disconnecting; shown only while signed in. */
  warning: string | undefined;
  /** Why the last step did not work, or what it left to do. */
  fault: string | undefined;
};

function WaitingStage({
  about,
  url,
  onCancel,
  faultLine,
}: {
  about: string;
  url: string;
  onCancel: () => void;
  faultLine: ReactNode;
}) {
  return (
    <section
      className={form.group}
      data-slot="sign-in-form"
      aria-label={about}
      aria-busy
    >
      <p className={form.hint} role="status">
        {text.waiting}
      </p>
      {faultLine}
      <div className={styles.actions}>
        <Button size="sm" type="button" variant="outline" onClick={onCancel}>
          {text.cancel}
        </Button>
        {/* If the browser blocked the new tab, the person can open the link themselves. */}
        <a
          className={styles.link}
          href={url}
          target="_blank"
          rel="noopener noreferrer"
        >
          {text.openAgain}
        </a>
      </div>
    </section>
  );
}

function SignedOutStage({
  about,
  stage,
  faultLine,
}: {
  about: string;
  stage: Extract<SignInStage, { step: "signedOut" }>;
  faultLine: ReactNode;
}) {
  const id = useId();
  return (
    <section
      className={form.group}
      data-slot="sign-in-form"
      aria-label={about}
      aria-busy={stage.starting}
    >
      {/* What happened is what to act on, so it leads at the words' own strength. */}
      {stage.lapsed ? <p className={styles.warning}>{text.signedOut}</p> : null}
      {faultLine}
      <div className={styles.actions}>
        <Button
          size="sm"
          type="button"
          aria-describedby={`${id}-hint`}
          disabled={stage.starting}
          onClick={stage.onSignIn}
        >
          {stage.lapsed ? text.signInAgain : text.signIn}
        </Button>
      </div>
      <p id={`${id}-hint`} className={form.hint}>
        {text.signInHint}
      </p>
    </section>
  );
}

function SignedInStage({
  about,
  stage,
  warning,
  faultLine,
}: {
  about: string;
  stage: Extract<SignInStage, { step: "signedIn" }>;
  warning: string | undefined;
  faultLine: ReactNode;
}) {
  const busy = stage.starting || stage.disconnecting;
  return (
    <section
      className={form.group}
      data-slot="sign-in-form"
      aria-label={about}
      aria-busy={busy}
    >
      <p className={styles.account}>
        {stage.account === undefined
          ? text.signedIn
          : text.signedInAs(stage.account)}
      </p>
      {/* A warning the person must not miss, so at the words' own strength. */}
      {warning === undefined ? null : (
        <p className={styles.warning}>{warning}</p>
      )}
      {faultLine}
      <div className={styles.actions}>
        <Button size="sm" type="button" disabled={busy} onClick={stage.onUse}>
          {text.use}
        </Button>
        <Button
          size="sm"
          type="button"
          variant="outline"
          disabled={busy}
          onClick={stage.onSignInAgain}
        >
          {text.signInAgain}
        </Button>
        {/* Disconnecting takes a second, deliberate press. */}
        <ConfirmButton
          variant="ghost"
          size="sm"
          disabled={busy}
          confirmLabel={text.confirmDisconnect}
          onConfirm={stage.onDisconnect}
        >
          {stage.disconnecting ? text.disconnecting : text.disconnect}
        </ConfirmButton>
      </div>
    </section>
  );
}

/** How the form looks in each stage, drawn from its props alone. */
export function SignInFormView({
  about,
  stage,
  warning,
  fault,
}: SignInFormViewProps) {
  const faultLine =
    fault === undefined ? null : (
      <p className={form.fault} role="alert">
        {fault}
      </p>
    );
  if (stage.step === "reading")
    return (
      <div className={form.group} data-slot="sign-in-form">
        <p className={form.hint} role="status">
          {text.reading}
        </p>
        {faultLine}
      </div>
    );
  if (stage.step === "waiting")
    return (
      <WaitingStage
        about={about}
        url={stage.url}
        onCancel={stage.onCancel}
        faultLine={faultLine}
      />
    );
  if (stage.step === "signedOut")
    return <SignedOutStage about={about} stage={stage} faultLine={faultLine} />;
  return (
    <SignedInStage
      about={about}
      stage={stage}
      warning={warning}
      faultLine={faultLine}
    />
  );
}
