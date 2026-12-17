import { MessageSquare } from "lucide-react";
import { useCopy } from "@corbits/react-ui";
import { wording } from "../../config.ts";
import { FeedbackDialogView } from "../feedback-dialog/feedback-dialog.view.tsx";
import type { FeedbackDialogViewProps } from "../feedback-dialog/feedback-dialog.types.ts";
import styles from "./sidebar-footer.module.css";

/** Quiet version readout and technical feedback entry point at the foot of a sidebar. */
export function SidebarFooter({
  onFeedback,
  feedback,
}: {
  /** Opens the host's feedback flow in place of the form below. */
  onFeedback?: () => void;
  /** The technical feedback form, as the page's model keeps it; absent, there is no Feedback button. */
  feedback?: FeedbackDialogViewProps | undefined;
}) {
  // Without the form's model, as while a project opens, only the version itself is known to copy.
  const version = useCopy();
  const copied = feedback?.environmentCopied ?? version.copied;

  const handleVersionClick = () => {
    if (feedback !== undefined) feedback.onCopyEnvironment();
    else void version.copy(`Builder v${__BUILDER_VERSION__}`);
  };

  const handleFeedbackClick = () => {
    if (onFeedback !== undefined) onFeedback();
    else feedback?.onOpenChange(true);
  };

  return (
    <footer className={styles.footer} data-slot="sidebar-footer">
      <button
        type="button"
        className={styles.version}
        title={
          feedback === undefined
            ? wording.feedback.copyVersion
            : wording.feedback.copyEnvironment
        }
        onClick={handleVersionClick}
      >
        {copied ? wording.feedback.copied : `v${__BUILDER_VERSION__}`}
      </button>
      {onFeedback === undefined && feedback === undefined ? null : (
        <button
          type="button"
          className={styles.feedback}
          aria-label={wording.feedback.open}
          onClick={handleFeedbackClick}
        >
          <MessageSquare aria-hidden="true" />
          <span>{wording.feedback.button}</span>
        </button>
      )}
      {feedback === undefined ? null : <FeedbackDialogView {...feedback} />}
    </footer>
  );
}
