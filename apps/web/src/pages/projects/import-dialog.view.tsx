import { Checkbox } from "@corbits/react-ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { Button } from "../../components/primitives.tsx";
import { wording } from "../../config.ts";
import styles from "./import-dialog.module.css";
import type { ImportReview } from "./projects.types.ts";

const text = wording.importProject;

type ReviewOf<Source extends ImportReview["source"]> = Extract<
  ImportReview,
  { source: Source }
> & { busy: boolean };

function ApprovalsReview({
  fileName,
  documents,
  busy,
  onImport,
  onCancel,
}: ReviewOf<"export">) {
  return (
    <>
      <DialogHeader>
        <DialogTitle>{text.marksApproved(fileName, documents)}</DialogTitle>
        <DialogDescription>{text.approvalsLead}</DialogDescription>
      </DialogHeader>
      <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          {wording.action.cancel}
        </Button>
        <Button disabled={busy} onClick={() => onImport(false)}>
          {text.withoutApprovals}
        </Button>
        <Button
          variant="primary"
          disabled={busy}
          onClick={() => onImport(true)}
        >
          {text.withApprovals}
        </Button>
      </DialogFooter>
    </>
  );
}

function FolderReview({
  reading: {
    title,
    folderName,
    code,
    found,
    toWrite,
    empty,
    warnings,
    leaveOut,
  },
  busy,
  onLeaveOut,
  onImport,
  onCancel,
}: ReviewOf<"folder">) {
  const codeLine =
    code === null ? text.folderNoCode : text.folderCode(code.files, code.size);
  const hasDetails =
    found.length > 0 ||
    (toWrite.length > 0 && !empty) ||
    warnings.length > 0 ||
    leaveOut.length > 0;
  return (
    <>
      <DialogHeader>
        <DialogTitle>{text.folderTitle(title, folderName)}</DialogTitle>
        <DialogDescription>
          {empty ? text.folderNothing : codeLine}
        </DialogDescription>
      </DialogHeader>
      {hasDetails ? (
        <DialogBody className={styles.details}>
          {found.length > 0 ? (
            <p>{text.folderFound(found.join(", "))}</p>
          ) : null}
          {toWrite.length > 0 && !empty ? (
            <p>{text.folderToWrite(toWrite.join(", "))}</p>
          ) : null}
          {warnings.length > 0 ? (
            <ul className={styles.warnings}>
              {warnings.map((warning) => (
                <li key={warning}>{warning}</li>
              ))}
            </ul>
          ) : null}
          {leaveOut.length > 0 ? (
            <div
              role="group"
              aria-label={text.folderLeaveOut}
              className={styles.leaveOut}
            >
              <p>{text.folderLeaveOut}</p>
              {leaveOut.map(({ path, reason, leftOut }) => (
                <Checkbox
                  key={path}
                  label={`${path}, ${reason}`}
                  checked={leftOut}
                  disabled={busy}
                  onCheckedChange={(checked) =>
                    onLeaveOut(path, checked === true)
                  }
                />
              ))}
            </div>
          ) : null}
        </DialogBody>
      ) : null}
      <DialogFooter>
        <Button variant="ghost" disabled={busy} onClick={onCancel}>
          {wording.action.cancel}
        </Button>
        <Button
          variant="primary"
          loading={busy}
          disabled={busy || empty}
          onClick={onImport}
        >
          {text.folderImport}
        </Button>
      </DialogFooter>
    </>
  );
}

/** What an import holds, for the person to settle before it becomes a project. */
export function ImportDialog({
  review,
  busy,
}: {
  review: ImportReview;
  /** The folder is being read again or the import runs, so the dialog waits. */
  busy: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) review.onCancel();
      }}
    >
      <DialogContent>
        {review.source === "export" ? (
          <ApprovalsReview {...review} busy={busy} />
        ) : (
          <FolderReview {...review} busy={busy} />
        )}
      </DialogContent>
    </Dialog>
  );
}
