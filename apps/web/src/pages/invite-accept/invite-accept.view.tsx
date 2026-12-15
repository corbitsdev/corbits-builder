import type { ReactNode } from "react";
import { wording } from "../../config.ts";
import {
  Banner,
  Button,
  Mark,
  StateLabel,
} from "../../components/ui/components.jsx";
import type { InvitationAcceptViewProps } from "./invite-accept.types.ts";

const text = wording.invitation;

type InvitedState = Extract<
  InvitationAcceptViewProps["invitation"],
  { status: "invited" }
>;

function InvitationDetails({
  invitation,
  pending,
}: {
  invitation: InvitedState;
  pending: boolean;
}) {
  const fields: readonly { label: string; value: string }[] = [
    { label: text.invitedBy, value: invitation.invitedBy },
    { label: text.workspace, value: invitation.workspace },
    { label: text.role, value: invitation.role },
    { label: text.email, value: invitation.email },
  ];
  return (
    <div>
      <div>
        {fields.map(({ label, value }) => (
          <div key={label}>
            <div>
              <b>{label}</b>
            </div>
            <span>{value}</span>
          </div>
        ))}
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
  );
}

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
      <InvitationDetails invitation={invitation} pending={pending} />
      {answer}
    </div>
  );
}
