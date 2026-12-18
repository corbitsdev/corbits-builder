export type ServerAuthState = "unknown" | "signed-out" | "signed-in";

export type FirstRunScreen = "boot" | "auth" | "ready";

export function firstRunScreen(input: {
  auth: ServerAuthState;
}): FirstRunScreen {
  // Signed-out is known independently of any status probe: a 401 on the
  // session check itself is what reveals it (e.g. the server restarted and the
  // session cookie no longer holds).
  if (input.auth === "signed-out") return "auth";
  if (input.auth === "unknown") return "boot";
  return "ready";
}
