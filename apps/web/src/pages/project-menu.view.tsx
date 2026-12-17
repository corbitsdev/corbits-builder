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
import { Button, Fault, Field, MenuPanel } from "../components/primitives.tsx";
import styles from "./project-menu.module.css";
import type {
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
  renameDialog,
  exportDialog,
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
        </MenuPanel>
      </Menu>
      <DialogEventBoundary>{renameDialog}</DialogEventBoundary>
      <DialogEventBoundary>{exportDialog}</DialogEventBoundary>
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
