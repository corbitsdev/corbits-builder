import { useAuth, type AuthProps } from "./auth.model.ts";
import { AuthView } from "./auth.view.tsx";

export function Auth(props: AuthProps) {
  return <AuthView {...useAuth(props)} />;
}
