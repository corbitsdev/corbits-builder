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
import type { RefusedFolder } from "./projects.types.ts";

/** Says why a picked folder can't be used, in place of switching to it. */
export function RefusedFolderDialog({ reason, onClose }: RefusedFolder) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{wording.projectFolder.cannotUse}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <DialogDescription>{reason}</DialogDescription>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose}>{wording.action.close}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
