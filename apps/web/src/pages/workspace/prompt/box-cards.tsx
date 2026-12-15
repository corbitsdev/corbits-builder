import type { PendingDocumentApproval } from "@corbits-builder/schemas/conversation";
import { Button } from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import styles from "./box-cards.module.css";

export function ScreenCard({
  title,
  onOpen,
}: {
  title: string;
  /** Opens the space; absent while the screen is already in sight. */
  onOpen?: (() => void) | undefined;
}) {
  const ask = wording.promptBox.waiting.screen(title);
  return (
    <section
      className={styles.card}
      aria-label={ask}
      data-slot="box-card"
      data-kind="screen"
    >
      <header className={styles.head}>
        <p className={styles.ask}>{ask}</p>
        {onOpen === undefined ? null : (
          <Button
            type="button"
            size="sm"
            variant="outline"
            className={styles.open}
            onClick={onOpen}
          >
            {wording.promptBox.waiting.openScreen}
          </Button>
        )}
      </header>
    </section>
  );
}

function approvalDocumentName(approval: PendingDocumentApproval): string {
  const known =
    wording.deliverableFileLabels[approval.kind] ??
    wording.documentTab[approval.kind];
  if (known !== undefined) return known;
  const trimmed = approval.title.split(/\s*(?::|—|–)\s*/u)[0]?.trim();
  return trimmed !== undefined && trimmed !== "" ? trimmed : approval.title;
}

export function ApprovalCard({
  approval,
  approving,
  onApprove,
}: {
  approval: PendingDocumentApproval;
  approving: boolean;
  onApprove: () => void;
}) {
  const docName = approvalDocumentName(approval);
  const label = approval.gated ? `Approve ${docName}` : "Looks good";
  const ask = `${docName} v${String(approval.version)}`;
  return (
    <section
      className={styles.card}
      aria-label={label}
      data-slot="box-card"
      data-kind="approval"
    >
      <header className={styles.head}>
        <p className={styles.ask}>{ask}</p>
        <Button
          type="button"
          size="sm"
          variant="primary"
          className={styles.open}
          disabled={approving}
          onClick={onApprove}
        >
          {label}
        </Button>
      </header>
    </section>
  );
}
