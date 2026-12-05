/**
 * The invitation accept screen as it looks: who invited the person and into
 * what, with the way to accept, or what became of the invitation instead.
 */
import type { ReactNode } from "react";
import type { Invitation } from "@corbits-builder/schemas/invitation";
import { wording } from "../config.ts";
import { Banner, Button, Mark, StateLabel } from "../components.jsx";

const text = wording.invitation;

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

export function InvitationAcceptView({
  invitation,
  signedIn,
  accepting,
  onAccept,
  onSignIn,
  onOpenProjects,
}: InvitationAcceptViewProps) {
  if (invitation.status === "accepted") {
    return (
      <div>
        <Mark size={26} />
        <h1>{text.welcome}</h1>
        <p>{text.member(invitation.role)}</p>
        <Button variant="primary" onClick={onOpenProjects}>
          {text.openProjects}
        </Button>
      </div>
    );
  }

  if (invitation.status === "unreadable") {
    return (
      <div>
        <Mark size={26} />
        <h1>{text.unreadable}</h1>
        <Banner tone="error" title={invitation.reason} />
        <p>{text.askAgain}</p>
      </div>
    );
  }

  if (invitation.status === "opening") {
    return (
      <div>
        <Mark size={26} />
        <h1>{text.opening}</h1>
      </div>
    );
  }

  const pending = invitation.state === "pending";

  let answer: ReactNode;
  if (!pending)
    answer = <p>{text.closed(text.state[invitation.state].toLowerCase())}</p>;
  else if (!signedIn)
    answer = (
      <Banner tone="warning" title={text.signInFirst}>
        <p>{text.signInLead}</p>
        <Button variant="primary" onClick={onSignIn}>
          {wording.action.signIn}
        </Button>
      </Banner>
    );
  else
    answer = (
      <Button variant="primary" disabled={accepting} onClick={onAccept}>
        {accepting ? text.accepting : text.accept}
      </Button>
    );

  return (
    <div>
      <Mark size={26} />
      <h1>{text.title}</h1>
      <div>
        <div>
          <div>
            <div>
              <b>{text.invitedBy}</b>
            </div>
            <span>{invitation.invitedBy}</span>
          </div>
          <div>
            <div>
              <b>{text.workspace}</b>
            </div>
            <span>{invitation.workspace}</span>
          </div>
          <div>
            <div>
              <b>{text.role}</b>
            </div>
            <span>{invitation.role}</span>
          </div>
          <div>
            <div>
              <b>{text.email}</b>
            </div>
            <span>{invitation.email}</span>
          </div>
          <div>
            <div>
              <b>{text.stateLabel}</b>
            </div>
            <StateLabel tone={pending ? "info" : "warning"}>
              {text.state[invitation.state]}
            </StateLabel>
          </div>
        </div>
      </div>
      {answer}
    </div>
  );
}
