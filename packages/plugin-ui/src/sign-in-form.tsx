/**
 * A form that signs the person in at a plugin's provider, in place of pasting a key. The hub starts
 * the sign-in, the provider's page opens in a new tab, and the form waits until the hub has saved
 * the provider's token in the project. It shows which account a saved sign-in connected, and lets
 * the person sign in again or disconnect. No token reaches the browser.
 */
import { useEffect, useId, useRef, useState } from "react";
import { Button, ConfirmButton } from "@corbits/react-ui";
import type { HttpCredentialDeclaration } from "@corbits-builder/plugin";
import type { Credentials, SavedSignIn } from "./screen.ts";
import {
  followSignIn,
  SIGN_IN_DEADLINE_MS,
  type SignInEnd,
} from "./sign-in.ts";
import form from "./form.module.css";
import { text as kit } from "./text.ts";
import styles from "./sign-in-form.module.css";

const text = kit.signInForm;

export type SignInFormProps = {
  /** The credential's name as its plugin declares it. */
  name: string;
  declaration: HttpCredentialDeclaration;
  /** The host's supply, which saves the sign-in in the project. */
  credentials: Credentials;
  onSaved: () => void;
  /** A line the plugin's screen shows above the buttons, such as what still costs money there. */
  warning?: string;
};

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

/** How the form looks in each stage, drawn from its props alone. */
export function SignInFormView({
  about,
  stage,
  warning,
  fault,
}: SignInFormViewProps) {
  const id = useId();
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
          <Button type="button" variant="outline" onClick={stage.onCancel}>
            {text.cancel}
          </Button>
          {/* If the browser blocked the new tab, the person can open the link themselves. */}
          <a
            className={styles.link}
            href={stage.url}
            target="_blank"
            rel="noopener noreferrer"
          >
            {text.openAgain}
          </a>
        </div>
      </section>
    );
  if (stage.step === "signedOut")
    return (
      <section
        className={form.group}
        data-slot="sign-in-form"
        aria-label={about}
        aria-busy={stage.starting}
      >
        {/* What happened is what to act on, so it leads at the words' own strength. */}
        {stage.lapsed ? (
          <p className={styles.warning}>{text.signedOut}</p>
        ) : null}
        {faultLine}
        <div className={styles.actions}>
          <Button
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
        <Button type="button" disabled={busy} onClick={stage.onUse}>
          {text.use}
        </Button>
        <Button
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

export function SignInForm({
  name,
  declaration,
  credentials,
  onSaved,
  warning,
}: SignInFormProps) {
  // Undefined while reading; null when the project has no sign-in.
  const [saved, setSaved] = useState<SavedSignIn | null>();
  const [waiting, setWaiting] = useState<{ id: string; url: string }>();
  const [starting, setStarting] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [fault, setFault] = useState<string>();
  // Aborts following a sign-in when the form unmounts or the person cancels.
  const following = useRef<AbortController>(undefined);
  const current = useRef(true);
  useEffect(() => {
    current.current = true;
    return () => {
      current.current = false;
      following.current?.abort();
    };
  }, []);

  useEffect(() => {
    // oxlint-disable-next-line promise/prefer-await-to-then
    credentials.signIn.saved(name).then(
      (read) => {
        if (current.current) setSaved(read ?? null);
      },
      (cause: unknown) => {
        if (!(cause instanceof Error)) throw cause;
        if (!current.current) return;
        // If the read fails, the form can only offer to sign in.
        setFault(text.readFailed);
        setSaved(null);
      },
    );
  }, [credentials, name]);

  const ended = (end: SignInEnd) => {
    if (end.status === "done") {
      onSaved();
      return;
    }
    if (end.status === "cancelled") return;
    setFault(text.failed(end.status === "failed" ? end.code : end.status));
  };

  const signIn = async () => {
    if (starting || waiting !== undefined) return;
    setStarting(true);
    setFault(undefined);
    let started: { id: string; url: string };
    try {
      started = await credentials.signIn.start(name);
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause;
      if (current.current) {
        setFault(text.failed(cause.message));
        setStarting(false);
      }
      return;
    }
    window.open(started.url, "_blank", "noopener");
    if (!current.current) return;
    setStarting(false);
    setWaiting(started);
    const controller = new AbortController();
    following.current = controller;
    try {
      const end = await followSignIn(
        () => credentials.signIn.status(started.id),
        {
          deadline: Date.now() + SIGN_IN_DEADLINE_MS,
          signal: controller.signal,
        },
      );
      if (current.current) ended(end);
    } catch (cause) {
      if (controller.signal.aborted) return;
      if (!(cause instanceof Error)) throw cause;
      if (current.current) setFault(text.failed(cause.message));
    } finally {
      if (current.current) setWaiting(undefined);
    }
  };

  const cancel = () => {
    if (waiting === undefined) return;
    following.current?.abort();
    setWaiting(undefined);
    // The hub stops waiting too, so a code the provider sends now is not exchanged.
    // oxlint-disable-next-line promise/prefer-await-to-then
    credentials.signIn.cancel(waiting.id).catch((cause: unknown) => {
      if (!(cause instanceof Error)) throw cause;
    });
  };

  const disconnect = async () => {
    if (disconnecting) return;
    setDisconnecting(true);
    setFault(undefined);
    try {
      const { code } = await credentials.signIn.disconnect(name);
      if (!current.current) return;
      setSaved(null);
      if (code === "provider_may_hold_grant") setFault(text.providerMayHold);
    } catch (cause) {
      if (!(cause instanceof Error)) throw cause;
      if (current.current) setFault(text.notDisconnected);
    } finally {
      if (current.current) setDisconnecting(false);
    }
  };

  const stage: SignInStage =
    waiting !== undefined
      ? { step: "waiting", url: waiting.url, onCancel: cancel }
      : saved === undefined
        ? { step: "reading" }
        : saved === null || saved.signedOut
          ? {
              step: "signedOut",
              lapsed: saved?.signedOut ?? false,
              onSignIn: () => void signIn(),
              starting,
            }
          : {
              step: "signedIn",
              account: saved.account,
              onUse: onSaved,
              onSignInAgain: () => void signIn(),
              onDisconnect: () => void disconnect(),
              starting,
              disconnecting,
            };
  return (
    <SignInFormView
      about={declaration.about}
      stage={stage}
      warning={warning}
      fault={fault}
    />
  );
}
