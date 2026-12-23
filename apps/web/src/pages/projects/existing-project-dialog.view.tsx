import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { Button, Fault } from "../../components/primitives.tsx";
import { wording } from "../../config.ts";
import type { ExistingProject } from "./projects.types.ts";

const text = wording.projectFolder.existing;

/** Offers the project that already works in a picked folder, in place of switching to the folder. */
export function ExistingProjectDialog({
  title,
  archived,
  relation,
  restoring,
  fault,
  onConfirm,
  onCancel,
}: ExistingProject) {
  const confirm = archived ? wording.action.unarchive : text.open;
  return (
    <Dialog
      open
      onOpenChange={(open) => (open || restoring ? undefined : onCancel())}
    >
      <DialogContent data-busy={restoring || undefined}>
        <DialogHeader>
          <DialogTitle>{text.title(confirm, title)}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <DialogDescription>
            {text.said(title, relation, archived)}
          </DialogDescription>
          {fault === null ? null : <Fault>{fault}</Fault>}
        </DialogBody>
        <DialogFooter>
          <Button disabled={restoring} onClick={onCancel}>
            {wording.action.cancel}
          </Button>
          <Button variant="primary" loading={restoring} onClick={onConfirm}>
            {restoring ? text.restoring : confirm}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
