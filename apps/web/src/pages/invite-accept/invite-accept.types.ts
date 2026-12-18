import type { Invitation } from "@corbits-builder/schemas/invitation";

export type InvitationAcceptViewProps = {
  /** The invitation as far as it is known: still being read, unreadable, read, or just accepted. */
  invitation:
    | { status: "opening" }
    | { status: "unreadable"; reason: string }
    | {
        status: "invited";
        invitedBy: string;
        workspace: string;
        role: string;
        email: string;
        /** Only a pending invitation can still be accepted. */
        state: Invitation["state"];
      }
    | {
        status: "accepted";
        /** The role the person now holds, when its name could be read. */
        role: string | null;
      };
  /** Accepting needs an account; without one the screen sends the person to sign in. */
  signedIn: boolean;
  accepting: boolean;
  onAccept: () => void;
  onSignIn: () => void;
  onOpenProjects: () => void;
};
