import type { ReactNode } from "react";
import { AuthLayout, DitherCanvas } from "@corbits/react-ui";
import { productName, wording } from "../../config.ts";
import {
  Banner,
  Button,
  EntryHeading,
  Mark,
  StateLabel,
} from "../../components/primitives.tsx";
import type { InvitationAcceptViewProps } from "./invite-accept.types.ts";
import styles from "./invite-accept.module.css";

const text = wording.invitation;

type InvitedState = Extract<
  InvitationAcceptViewProps["invitation"],
  { status: "invited" }
>;

/** The entry screens' frame, as sign-in and model setup draw it: the brand, then one column. */
function InvitationFrame({ children }: { children: ReactNode }) {
  return (
    <AuthLayout
      brand={
        <>
          <Mark size={22} />
          <span>{productName}</span>
        </>
      }
      panel={<DitherCanvas />}
    >
      <div className={styles.column}>{children}</div>
    </AuthLayout>
  );
}

function InvitationDetails({
  invitation,
  pending,
}: {
  invitation: InvitedState;
  pending: boolean;
}) {
  const fields: readonly { label: string; value: ReactNode }[] = [
    { label: text.invitedBy, value: invitation.invitedBy },
    { label: text.workspace, value: invitation.workspace },
    { label: text.role, value: invitation.role },
    { label: text.email, value: invitation.email },
    {
      label: text.stateLabel,
      value: (
        <StateLabel tone={pending ? "info" : "warning"}>
          {text.state[invitation.state]}
        </StateLabel>
      ),
    },
  ];
  return (
    <dl className={styles.details}>
      {fields.map(({ label, value }) => (
        <div key={label} className={styles.detail}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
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
  if (invitation.status === "accepted")
    return (
      <InvitationFrame>
        <EntryHeading
          title={text.welcome}
          lead={text.member(invitation.role)}
        />
        <div className={styles.actions}>
          <Button variant="primary" onClick={onOpenProjects}>
            {text.openProjects}
          </Button>
        </div>
      </InvitationFrame>
    );

  if (invitation.status === "unreadable")
    return (
      <InvitationFrame>
        <EntryHeading title={text.unreadable} lead={text.askAgain} />
        <Banner tone="error" title={invitation.reason} />
      </InvitationFrame>
    );

  if (invitation.status === "opening")
    return (
      <InvitationFrame>
        <EntryHeading title={text.opening} />
      </InvitationFrame>
    );

  const pending = invitation.state === "pending";
  let answer: ReactNode;
  if (!pending)
    answer = (
      <p className={styles.note}>
        {text.closed(text.state[invitation.state].toLowerCase())}
      </p>
    );
  else if (!signedIn)
    answer = (
      <>
        <Banner tone="warning" title={text.signInFirst}>
          <p>{text.signInLead}</p>
        </Banner>
        <div className={styles.actions}>
          <Button variant="primary" onClick={onSignIn}>
            {wording.action.signIn}
          </Button>
        </div>
      </>
    );
  else
    answer = (
      <div className={styles.actions}>
        <Button variant="primary" loading={accepting} onClick={onAccept}>
          {accepting ? text.accepting : text.accept}
        </Button>
      </div>
    );

  return (
    <InvitationFrame>
      <EntryHeading title={text.title} />
      <InvitationDetails invitation={invitation} pending={pending} />
      {answer}
    </InvitationFrame>
  );
}
