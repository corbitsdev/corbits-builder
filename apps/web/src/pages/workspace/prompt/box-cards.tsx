import type { PendingDocumentApproval } from "@corbits-builder/schemas/conversation";
import { useComposerBridge } from "@corbits-builder/plugin-ui/composer-bridge";
import { Markdown } from "@corbits-builder/plugin-ui/markdown";
import { Badge } from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import { BookOpenText, ChevronUp } from "lucide-react";
import { Button } from "../../../components/primitives.tsx";
import titles from "../card-title.module.css";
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
        <p className={`${titles.cardTitle} ${styles.ask}`}>{ask}</p>
        {onOpen === undefined ? null : (
          <Button size="sm" variant="outline" onClick={onOpen}>
            <ChevronUp aria-hidden="true" />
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
  onOpen,
}: {
  approval: PendingDocumentApproval;
  approving: boolean;
  onApprove: () => void;
  /** Opens the document in the project pane; absent while the document is already open. */
  onOpen?: (() => void) | undefined;
}) {
  const bridge = useComposerBridge();
  const docName = approvalDocumentName(approval);
  const words = wording.documentApproval;
  const label = approval.gated ? words.cardApprove : words.cardLooksGood;
  const accessibleLabel = approval.gated
    ? words.cardApproveLabel(docName)
    : words.cardLooksGoodLabel(docName);
  const summary = approval.summary?.trim();
  const showSummary =
    onOpen !== undefined && summary !== undefined && summary !== "";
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
        <p className={`${titles.cardTitle} ${styles.ask}`}>
          {docName}{" "}
          <Badge tone="neutral" className={styles.version}>
            {words.cardVersion(approval.version)}
          </Badge>
          {showSummary ? (
            <span className={styles.askNote}> {words.cardSummary}</span>
          ) : null}
        </p>
        {onOpen === undefined ? null : (
          <Button size="sm" variant="outline" onClick={onOpen}>
            <BookOpenText aria-hidden="true" />
            {words.cardRead}
          </Button>
        )}
      </header>
      {showSummary ? (
        <div className={styles.detail} data-slot="approval-summary">
          <Markdown source={summary} />
        </div>
      ) : null}
      {slot === null ? action : slot(action)}
    </section>
  );
}
