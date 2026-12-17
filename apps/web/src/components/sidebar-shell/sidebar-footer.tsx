import { Check, Copy, MessageSquare } from "lucide-react";
import { Button, useCopy } from "@corbits/react-ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { useState } from "react";
import { buildDiagnosticSummary } from "../../lib/diagnostics.ts";
import styles from "./sidebar-footer.module.css";

/** Quiet version readout and technical feedback entry point at the foot of a sidebar. */
export function SidebarFooter({
  onAbout,
  onFeedback,
}: {
  /** Opens Settings on its About tab; absent, the version is copied. */
  onAbout?: () => void;
  /** Opens the host's feedback flow; absent, a dialog offers the diagnostics to copy. */
  onFeedback?: () => void;
}) {
  const [feedbackOpen, setFeedbackOpen] = useState(false);
  const [diagnostics, setDiagnostics] = useState("");
  const [copyFailed, setCopyFailed] = useState(false);
  const { copied: versionCopied, copy: copyVersion } = useCopy();
  const { copied: diagnosticsCopied, copy: copyDiagnostics } = useCopy();

  const handleVersionClick = () => {
    if (onAbout !== undefined) {
      onAbout();
      return;
    }
    void copyVersion(`Builder v${__BUILDER_VERSION__}`);
  };

  const handleFeedbackClick = () => {
    if (onFeedback !== undefined) {
      onFeedback();
      return;
    }
    setDiagnostics(buildDiagnosticSummary());
    setCopyFailed(false);
    setFeedbackOpen(true);
  };

  const handleCopyDiagnostics = () => {
    void (async () => {
      const ok = await copyDiagnostics(diagnostics);
      setCopyFailed(!ok);
    })();
  };

  return (
    <footer className={styles.footer} data-slot="sidebar-footer">
      <button
        type="button"
        className={styles.version}
        title={
          onAbout !== undefined
            ? `Builder v${__BUILDER_VERSION__} — open About`
            : `Copy Builder v${__BUILDER_VERSION__}`
        }
        onClick={handleVersionClick}
      >
        {versionCopied ? "Copied" : `v${__BUILDER_VERSION__}`}
      </button>
      <button
        type="button"
        className={styles.feedback}
        aria-label="Share technical feedback"
        onClick={handleFeedbackClick}
      >
        <MessageSquare aria-hidden="true" />
        <span>Feedback</span>
      </button>
      <FeedbackDialog
        open={feedbackOpen}
        onOpenChange={setFeedbackOpen}
        diagnostics={diagnostics}
        copied={diagnosticsCopied}
        copyFailed={copyFailed}
        onCopy={handleCopyDiagnostics}
      />
    </footer>
  );
}

function FeedbackDialog({
  open,
  onOpenChange,
  diagnostics,
  copied,
  copyFailed,
  onCopy,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  diagnostics: string;
  copied: boolean;
  copyFailed: boolean;
  onCopy: () => void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className={styles.dialog}>
        <DialogHeader>
          <DialogTitle>Share technical feedback</DialogTitle>
          <DialogDescription>
            Copy these details and include what you were trying to do when
            reporting an issue to the Corbits team.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <pre className={styles.diagnostics}>{diagnostics}</pre>
          {copyFailed ? (
            <p className={styles.dialogError} role="alert">
              Clipboard access failed. Select and copy the details above
              manually.
            </p>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => onOpenChange(false)}
          >
            Close
          </Button>
          <Button type="button" variant="primary" onClick={onCopy}>
            {copied ? (
              <Check aria-hidden="true" />
            ) : (
              <Copy aria-hidden="true" />
            )}
            <span>{copied ? "Copied" : "Copy diagnostics"}</span>
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
