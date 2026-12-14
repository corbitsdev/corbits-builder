import { useState } from "react";
import { wording } from "../../config.ts";
import { signInServer, signUpServer } from "../../api/auth.ts";
import type { AuthMode, AuthViewProps } from "./auth.types.ts";

export type AuthProps = { onSignedIn: () => void };

const PASSWORD_MIN = 8;
const text = wording.auth;

export function useAuth({ onSignedIn }: AuthProps): AuthViewProps {
  const [mode, setMode] = useState<AuthMode>("sign-in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = async () => {
    if (busy) return;
    if (password.length < PASSWORD_MIN) {
      setError(text.passwordTooShort(PASSWORD_MIN));
      return;
    }
    setBusy(true);
    setError(null);
    try {
      const trimmedEmail = email.trim();
      if (mode === "sign-up") {
        await signUpServer({
          email: trimmedEmail,
          password,
          name: name.trim(),
        });
      } else {
        await signInServer({ email: trimmedEmail, password });
      }
      onSignedIn();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setBusy(false);
    }
  };

  return {
    mode,
    onModeChange: (next) => {
      setMode(next);
      setPassword("");
      setError(null);
    },
    name,
    onNameChange: setName,
    email,
    onEmailChange: setEmail,
    password,
    onPasswordChange: setPassword,
    passwordMin: PASSWORD_MIN,
    busy,
    error,
    onSubmit: () => void submit(),
  };
}
