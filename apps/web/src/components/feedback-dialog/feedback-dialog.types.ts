export type FeedbackDialogViewProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** When the form was opened, which the details carry to find the spot in the logs. */
  openedAt: string;
  expected: string;
  happened: string;
  onExpectedChange: (text: string) => void;
  onHappenedChange: (text: string) => void;
  /** The text Copy puts on the clipboard: the report and every detail. */
  summary: string;
  /** The server's part of the details: still being read, read, or not readable. */
  server: "reading" | "read" | "failed";
  /** How many recent errors, the page's, its requests' and the server's, the details hold. */
  recentErrors: number;
  copied: boolean;
  copyFailed: boolean;
  onCopy: () => void;
  bundling: boolean;
  bundleFailed: boolean;
  /** The person may not change the workspace, which the server asks of whoever packs the bundle. */
  bundleDenied: boolean;
  onDownload: () => void;
};

/** The version readout beside the form's button: it copies the form's details, without a report. */
type EnvironmentCopy = {
  copied: boolean;
  onCopy: () => void;
};

/** The technical feedback form, and the version readout that copies its details. */
export type Feedback = {
  dialog: FeedbackDialogViewProps;
  environment: EnvironmentCopy;
};
