import { wording } from "../config.ts";
import { Checkbox, Input } from "@corbits/react-ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFieldLabel,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import {
  Menu,
  MenuItem,
  MenuSeparator,
  MenuTrigger,
} from "@corbits/react-ui/ui/menu";
import { useId, useState, type ReactNode } from "react";
import {
  Button,
  DangerMenuItem,
  Fault,
  Field,
  MenuPanel,
} from "../components/primitives.tsx";
import styles from "./project-menu.module.css";
import type {
  DeleteDialogViewProps,
  ExportDialogViewProps,
  ProjectMenuViewProps,
  RenameDialogViewProps,
} from "./project-menu.types.ts";

// Portaled, but React-nested in the host: its events bubble to a
// card face's handlers unless stopped here, the same as the menu's.
function DialogEventBoundary({ children }: { children: ReactNode }) {
  if (children === null) return null;
  return (
    <div
      onClick={(event) => event.stopPropagation()}
      onPointerDown={(event) => event.stopPropagation()}
      onContextMenu={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
    >
      {children}
    </div>
  );
}

export function ProjectMenuView({
  trigger,
  align,
  side,
  sideOffset,
  archived,
  shipped,
  onRename,
  onExport,
  onToggleShipped,
  onToggleArchived,
  onDelete,
  asksBeforeDelete,
  onCancelRemoval,
  renameDialog,
  exportDialog,
  deleteDialog,
}: ProjectMenuViewProps) {
  // Archiving takes two clicks, both in the menu: the second item only exists
  // after the first, so a slip cannot hide a project.
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <Menu
        onOpenChange={(open) => {
          if (!open) setConfirming(false);
        }}
      >
        <MenuTrigger asChild>{trigger}</MenuTrigger>
        <MenuPanel side={side} align={align} sideOffset={sideOffset}>
          <MenuItem onSelect={onRename}>
            {wording.renameProject.action}
          </MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={onExport}>
            {wording.exportProject.action}
          </MenuItem>
          {archived ? null : (
            <MenuItem onSelect={onToggleShipped}>
              {shipped ? wording.action.reopen : wording.action.markShipped}
            </MenuItem>
          )}
          <MenuSeparator />
          {archived ? (
            <MenuItem onSelect={onToggleArchived}>
              {wording.action.unarchive}
            </MenuItem>
          ) : null}
          {archived || confirming ? null : (
            <MenuItem
              onSelect={(event) => {
                event.preventDefault();
                setConfirming(true);
              }}
            >
              {wording.action.archive}…
            </MenuItem>
          )}
          {archived || !confirming ? null : (
            <MenuItem onSelect={onToggleArchived}>
              {wording.action.confirmArchive}
            </MenuItem>
          )}
          {onCancelRemoval === null ? null : (
            <MenuItem onSelect={onCancelRemoval}>
              {wording.removal.cancel}
            </MenuItem>
          )}
          <DangerMenuItem onSelect={onDelete}>
            {asksBeforeDelete
              ? `${wording.action.delete}…`
              : wording.deleteProject.confirm}
          </DangerMenuItem>
        </MenuPanel>
      </Menu>
      <DialogEventBoundary>{renameDialog}</DialogEventBoundary>
      <DialogEventBoundary>{exportDialog}</DialogEventBoundary>
      <DialogEventBoundary>{deleteDialog}</DialogEventBoundary>
    </>
  );
}

/** Offers the sections the project has; a failed check offers the planning documents and says why. */
export function ExportDialogView({
  loading,
  failure,
  sections,
  onChoose,
  onExport,
  onClose,
}: ExportDialogViewProps) {
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{wording.exportProject.title}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          {loading ? (
            <p role="status">{wording.exportProject.loading}</p>
          ) : null}
          {failure === null ? null : <Fault>{failure}</Fault>}
          <div className={styles.sections}>
            {sections.map(({ section, available, chosen }) => (
              <Checkbox
                key={section}
                label={wording.exportProject.sections[section]}
                checked={chosen}
                disabled={!available}
                onCheckedChange={(checked) => onChoose(section, checked)}
              />
            ))}
          </div>
        </DialogBody>
        <DialogFooter>
          <Button onClick={onClose}>{wording.action.cancel}</Button>
          <Button
            variant="primary"
            disabled={!sections.some(({ chosen }) => chosen)}
            onClick={onExport}
          >
            {wording.exportProject.action}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** What must be dealt with before the project is deleted, a statement each. */
function Blockers({
  heading,
  blockers,
}: {
  heading: string;
  blockers: DeleteDialogViewProps["before"];
}) {
  const headingId = useId();
  if (blockers.length === 0) return null;
  return (
    <section className={styles.blockers} aria-labelledby={headingId}>
      <h3 id={headingId}>{heading}</h3>
      <ul>
        {blockers.map(({ key, statement }) => (
          <li key={key}>{statement}</li>
        ))}
      </ul>
    </section>
  );
}

/** Says what deleting removes, what stays and what is left undone before it can be confirmed. */
export function DeleteDialogView({
  title,
  loading,
  consequences,
  before,
  cannotDo,
  canDelete,
  deleting,
  start,
  failure,
  onDelete,
  onClose,
}: DeleteDialogViewProps) {
  const words = wording.deleteProject;
  const starting = start?.starting === true;
  const busy = deleting || starting;
  const somethingLeft = before.length + cannotDo.length > 0;
  const confirm = somethingLeft ? words.confirmAnyway : words.confirm;
  return (
    <Dialog
      open
      onOpenChange={(open) => (open || busy ? undefined : onClose())}
    >
      <DialogContent data-busy={busy || undefined}>
        <DialogHeader>
          <DialogTitle>{words.title(title)}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          {loading ? <p role="status">{words.reading}</p> : null}
          <div className={styles.consequences}>
            {consequences.map((consequence) => (
              <p key={consequence}>{consequence}</p>
            ))}
          </div>
          <Blockers heading={words.before} blockers={before} />
          <Blockers heading={words.cannotDo} blockers={cannotDo} />
          {start === null ? null : (
            <div>
              <p>{words.startLead}</p>
              {start.restores ? <p>{words.startRestores}</p> : null}
            </div>
          )}
          {somethingLeft ? <p>{words.anywayLeaves}</p> : null}
          {failure === null ? null : <Fault>{failure}</Fault>}
        </DialogBody>
        <DialogFooter>
          <Button disabled={busy} onClick={onClose}>
            {wording.action.cancel}
          </Button>
          <Button
            variant="destructive"
            loading={deleting}
            disabled={!canDelete || starting}
            onClick={onDelete}
          >
            {deleting ? words.deleting : confirm}
          </Button>
          {start === null ? null : (
            <Button
              variant="primary"
              loading={starting}
              disabled={deleting}
              onClick={start.onStart}
            >
              {starting ? words.starting : words.start}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function RenameDialogView({
  name,
  onNameChange,
  canSave,
  saving,
  onSave,
  onClose,
}: RenameDialogViewProps) {
  const nameId = `project-name-${useId()}`;
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{wording.renameProject.action}</DialogTitle>
        </DialogHeader>
        <DialogBody>
          <Field>
            <DialogFieldLabel htmlFor={nameId}>
              {wording.renameProject.name}
            </DialogFieldLabel>
            <Input
              id={nameId}
              autoFocus
              onFocus={(event) => event.target.select()}
              value={name}
              onChange={(event) => onNameChange(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Enter") onSave();
              }}
              aria-label={wording.renameProject.nameLabel}
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button disabled={saving} onClick={onClose}>
            {wording.action.cancel}
          </Button>
          <Button
            variant="primary"
            loading={saving}
            disabled={!canSave}
            onClick={onSave}
          >
            {saving ? wording.action.saving : wording.action.save}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
