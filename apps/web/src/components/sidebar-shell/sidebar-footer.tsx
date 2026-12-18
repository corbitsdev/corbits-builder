import { MessageSquare } from "lucide-react";
import { useCopy } from "@corbits/react-ui";
import { wording } from "../../config.ts";
import { FeedbackDialogView } from "../feedback-dialog/feedback-dialog.view.tsx";
import type { Feedback } from "../feedback-dialog/feedback-dialog.types.ts";
import styles from "./sidebar-footer.module.css";

/** Quiet version readout and technical feedback entry point at the foot of a sidebar. */
export function SidebarFooter({
  feedback,
}: {
  /** The technical feedback form, as the page's model keeps it; absent, there is no Feedback button. */
  feedback?: Feedback | undefined;
}) {
  // Without the form's model, as while a project opens, only the version itself is known to copy.
  const version = useCopy();
  const copied = feedback?.environment.copied ?? version.copied;

  const handleVersionClick = () => {
    if (feedback !== undefined) feedback.environment.onCopy();
    else void version.copy(wording.feedback.version(__BUILDER_VERSION__));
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
      {feedback === undefined ? null : (
        <>
          <button
            type="button"
            className={styles.feedback}
            aria-label={wording.feedback.open}
            onClick={() => feedback.dialog.onOpenChange(true)}
          >
            <MessageSquare aria-hidden="true" />
            <span>{wording.feedback.button}</span>
          </button>
          <FeedbackDialogView {...feedback.dialog} />
        </>
      )}
    </footer>
  );
}
