import type { PendingDocumentApproval } from "@corbits-builder/schemas/conversation";
import { useComposerBridge } from "@corbits-builder/plugin-ui/composer-bridge";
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
  const bridge = useComposerBridge();
  const docName = approvalDocumentName(approval);
  const label = approval.gated ? "Approve" : "Looks good";
  const accessibleLabel = approval.gated
    ? `Approve ${docName}`
    : `Looks good: ${docName}`;
  const ask = `${docName} v${String(approval.version)}`;
  const action = (
    <Button
      type="button"
      size="sm"
      variant="primary"
      aria-label={accessibleLabel}
      disabled={approving}
      onClick={onApprove}
    >
      {label}
    </Button>
  );
  const slot = bridge?.renderActions ?? null;
  return (
    <section
      className={styles.card}
      aria-label={accessibleLabel}
      data-slot="box-card"
      data-kind="approval"
    >
      <header className={styles.head}>
        <p className={styles.ask}>{ask}</p>
      </header>
      {slot === null ? action : slot(action)}
    </section>
  );
}
