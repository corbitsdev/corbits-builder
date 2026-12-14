import { useEffect, useRef, useState } from "react";
import type { HttpCredentialDeclaration } from "@corbits-builder/plugin";
import type { Credentials, SavedSignIn } from "./screen.ts";
import { followSignIn, SIGN_IN_DEADLINE_MS } from "./sign-in.ts";
import { SignInFormView, type SignInStage } from "./sign-in-form-view.tsx";
import { text as kit } from "./text.ts";

export {
  SignInFormView,
  type SignInFormViewProps,
  type SignInStage,
} from "./sign-in-form-view.tsx";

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

async function runSignInAttempt(
  name: string,
  credentials: Credentials,
  current: { current: boolean },
  following: { current: AbortController | undefined },
  callbacks: {
    setStarting: (value: boolean) => void;
    setWaiting: (value: { id: string; url: string } | undefined) => void;
    setFault: (value: string | undefined) => void;
    onSaved: () => void;
  },
) {
  callbacks.setStarting(true);
  callbacks.setFault(undefined);
  let started: { id: string; url: string };
  try {
    started = await credentials.signIn.start(name);
  } catch (cause) {
    if (!(cause instanceof Error)) throw cause;
    if (current.current) {
      callbacks.setFault(text.failed(cause.message));
      callbacks.setStarting(false);
    }
    return;
  }
  if (!current.current) return;
  window.open(started.url, "_blank", "noopener");
  callbacks.setStarting(false);
  callbacks.setWaiting(started);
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
    if (
      !current.current ||
      controller.signal.aborted ||
      following.current !== controller
    ) {
      return;
    }
    if (end.status === "done") callbacks.onSaved();
    else if (end.status !== "cancelled")
      callbacks.setFault(
        text.failed(end.status === "failed" ? end.code : end.status),
      );
  } catch (cause) {
    if (controller.signal.aborted || following.current !== controller) return;
    if (!(cause instanceof Error)) throw cause;
    if (current.current) callbacks.setFault(text.failed(cause.message));
  } finally {
    if (following.current === controller) {
      following.current = undefined;
      if (current.current) callbacks.setWaiting(undefined);
    }
  }
}

async function runCancelSignIn(credentials: Credentials, waitId: string) {
  try {
    await credentials.signIn.cancel(waitId);
  } catch (cause: unknown) {
    if (!(cause instanceof Error)) throw cause;
  }
}

async function runDisconnectSignIn(
  name: string,
  credentials: Credentials,
  current: { current: boolean },
  callbacks: {
    setDisconnecting: (value: boolean) => void;
    setFault: (value: string | undefined) => void;
    setSaved: (value: SavedSignIn | null) => void;
  },
) {
  callbacks.setDisconnecting(true);
  callbacks.setFault(undefined);
  try {
    const { code } = await credentials.signIn.disconnect(name);
    if (!current.current) return;
    callbacks.setSaved(null);
    if (code === "provider_may_hold_grant")
      callbacks.setFault(text.providerMayHold);
  } catch (cause) {
    if (!(cause instanceof Error)) throw cause;
    if (current.current) callbacks.setFault(text.notDisconnected);
  } finally {
    if (current.current) callbacks.setDisconnecting(false);
  }
}

function useSavedSignIn(
  name: string,
  credentials: Credentials,
  setFault: (fault: string | undefined) => void,
) {
  // Undefined while reading; null when the project has no sign-in.
  const [saved, setSaved] = useState<SavedSignIn | null>();
  useEffect(() => {
    let cancelled = false;
    const load = async () => {
      try {
        const read = await credentials.signIn.saved(name);
        if (!cancelled) setSaved(read ?? null);
      } catch (cause: unknown) {
        if (!(cause instanceof Error)) throw cause;
        if (cancelled) return;
        // If the read fails, the form can only offer to sign in.
        setFault(text.readFailed);
        setSaved(null);
      }
    };
    void load();
    return () => {
      cancelled = true;
    };
  }, [credentials, name, setFault]);
  return [saved, setSaved] as const;
}

function abortCurrent(holder: { current: AbortController | undefined }) {
  holder.current?.abort();
}

export function SignInForm({
  name,
  declaration,
  credentials,
  onSaved,
  warning,
}: SignInFormProps) {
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
      abortCurrent(following);
    };
  }, []);
  const [saved, setSaved] = useSavedSignIn(name, credentials, setFault);

  const signIn = () => {
    if (starting || waiting !== undefined) return;
    void runSignInAttempt(name, credentials, current, following, {
      setStarting,
      setWaiting,
      setFault,
      onSaved,
    });
  };

  const cancel = () => {
    if (waiting === undefined) return;
    const waitId = waiting.id;
    following.current?.abort();
    following.current = undefined;
    setWaiting(undefined);
    // The server stops waiting too, so a code the provider sends now is not exchanged.
    void runCancelSignIn(credentials, waitId);
  };

  const disconnect = () => {
    if (disconnecting) return;
    void runDisconnectSignIn(name, credentials, current, {
      setDisconnecting,
      setFault,
      setSaved,
    });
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
              onSignIn: signIn,
              starting,
            }
          : {
              step: "signedIn",
              account: saved.account,
              onUse: onSaved,
              onSignInAgain: signIn,
              onDisconnect: disconnect,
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
