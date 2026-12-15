export type AuthMode = "sign-up" | "sign-in";

export type AuthViewProps = {
  /** Whether the form signs in or creates an account. */
  mode: AuthMode;
  onModeChange: (mode: AuthMode) => void;
  name: string;
  onNameChange: (name: string) => void;
  email: string;
  onEmailChange: (email: string) => void;
  password: string;
  onPasswordChange: (password: string) => void;
  passwordMin: number;
  /** A sign-in or sign-up is in flight; the form and the switch wait. */
  busy: boolean;
  /** Why the last attempt did not go through. */
  error: string | null;
  onSubmit: () => void;
};
