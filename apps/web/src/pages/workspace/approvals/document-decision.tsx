/**
 * The person's decision on a pending approval, as the library's ToolApproval,
 * named by the tool that asked and its main argument. Approve records the
 * existing approve call; Not yet records a denial and takes the person to the
 * composer to say what to change.
 */
import { useContext, type ReactNode } from "react";
import { wording } from "../../../config.ts";
import {
  Button,
  ToolApproval,
  type ToolApprovalDecision,
} from "@corbits/react-ui";
import { ActionsSlot } from "@corbits-builder/plugin-ui/screen-actions";
import {
  ScreenSettledLine,
  SettledFrame,
} from "@corbits-builder/plugin-ui/screen-card";
import {
  approvalQuestion,
  approvalToolPart,
  runsShell,
  type ApprovalOutcome,
  type DocumentApproval,
} from "../collaboration.ts";
import styles from "./document-decision.module.css";

const text = wording.approval;

function settledLine(approval: DocumentApproval): string {
  return text.approved(
    approval.toolName === undefined
      ? text.settledUnnamed
      : approvalQuestion(approval.toolName, approval.subject),
  );
}

/** A decided approval is the person's turn, so the kit draws it as their bubble. */
function SettledDecision({ line }: { line: string }) {
  return (
    <SettledFrame title={line} untitled ended="answered">
      <ScreenSettledLine>{line}</ScreenSettledLine>
    </SettledFrame>
  );
}

function settledTitle(approval: DocumentApproval): string | undefined {
  if (approval.outcome?.status === "approved")
    return approval.outcome.scope === "always"
      ? text.always(settledLine(approval))
      : settledLine(approval);
  if (approval.outcome?.status === "rejected") return text.declined;
  return undefined;
}

/**
 * What a pending approval asks in the prompt box, in one line. Only a shell run's subject is a
 * command line, so only it reads as one; any other tool's subject is said under its ask.
 */
function approvalAsk(approval: DocumentApproval): string {
  if (approval.packages) return text.packages(approval.packages.join(", "));
  return runsShell(approval.toolName) && approval.subject !== undefined
    ? text.run
    : approvalQuestion(approval.toolName);
}

export function DocumentDecision({
  approval,
  disabled = false,
  error,
  onYes,
  onNo,
  countdown,
  place = "conversation",
}: {
  approval: DocumentApproval;
  disabled?: boolean;
  error?: string;
  onYes: () => void;
  onAlways: () => void;
  onNo: () => void;
  /** A typed yes about to approve this card. */
  countdown?: ReactNode;
  /** In the conversation, or inside the prompt box above the words. */
  place?: "conversation" | "box";
}) {
  const slot = useContext(ActionsSlot);
  // Waiting in the prompt box, the ask heads the card with Not yet beside it, what would run sits
  // beneath, and Yes stands where Send is. The library's card keeps its buttons inside it, so the
  // box draws the ask itself.
  if (place === "box" && approval.outcome === undefined) {
    const shell =
      runsShell(approval.toolName) && approval.subject !== undefined;
    const ask = approvalAsk(approval);
    const yes = (
      <div className={styles.answers} inert={disabled}>
        <Button type="button" size="sm" onClick={onYes}>
          {text.approve}
        </Button>
      </div>
    );
    return (
      <section className={styles.inBox} aria-label={ask}>
        <header className={styles.head}>
          <p className={styles.ask}>{ask}</p>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            className={styles.notYet}
            disabled={disabled}
            onClick={onNo}
          >
            {text.notYet}
          </Button>
        </header>
        {approval.subject === undefined ? null : shell ? (
          <pre className={styles.command}>
            <code>
              <span className={styles.prompt} aria-hidden>
                {text.shellPrompt}
              </span>
              {approval.subject}
            </code>
          </pre>
        ) : (
          <p className={styles.subject}>{approval.subject}</p>
        )}
        {countdown}
        {error === undefined ? null : (
          <p className={styles.error} role="alert">
            {error}
          </p>
        )}
        {slot === null ? yes : slot(yes)}
      </section>
    );
  }
  const title = settledTitle(approval);
  if (title !== undefined) return <SettledDecision line={title} />;
  const decide = (decision: ToolApprovalDecision) => {
    if (decision.outcome === "rejected") onNo();
    else onYes();
  };
  return (
    <ToolApproval
      className={styles.decision}
      data-once=""
      part={approvalToolPart(approval.approvalId, approval.outcome)}
      onDecide={decide}
      disabled={disabled}
      {...(error === undefined ? {} : { error })}
      labels={{
        title: approvalQuestion(approval.toolName, approval.subject),
        approve: text.approve,
        deny: text.notYet,
      }}
    >
      {countdown}
    </ToolApproval>
  );
}

/** The person's decision on packages the coder asks to install, this once or for the whole build. */
export function PackageDecision({
  approvalId,
  packages,
  outcome,
  disabled = false,
  error,
  onYes,
  onAlways,
  onNo,
  countdown,
}: {
  approvalId: string;
  packages: readonly string[];
  outcome?: ApprovalOutcome;
  disabled?: boolean;
  error?: string;
  onYes: () => void;
  onAlways: () => void;
  onNo: () => void;
  /** A typed yes about to approve this card. */
  countdown?: ReactNode;
}) {
  const allowed = text.packagesAllowed(packages.join(", "));
  if (outcome?.status === "approved")
    return (
      <SettledDecision
        line={outcome.scope === "always" ? text.always(allowed) : allowed}
      />
    );
  if (outcome?.status === "rejected")
    return (
      <SettledDecision line={text.packagesDeclined(packages.join(", "))} />
    );
  const decide = (decision: ToolApprovalDecision) => {
    if (decision.outcome === "rejected") onNo();
    else if (decision.scope === "always") onAlways();
    else onYes();
  };
  return (
    <ToolApproval
      className={styles.decision}
      part={approvalToolPart(approvalId, outcome)}
      onDecide={decide}
      disabled={disabled}
      {...(error === undefined ? {} : { error })}
      labels={{
        title: text.packages(packages.join(", ")),
        approve: text.approve,
        approveAlways: text.packagesAlways,
        deny: text.decline,
      }}
    >
      <p className={styles.next}>{text.packagesDetail}</p>
      {countdown}
    </ToolApproval>
  );
}
