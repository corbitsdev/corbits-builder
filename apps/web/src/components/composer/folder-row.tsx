import {
  Check,
  ChevronDown,
  Folder,
  FolderOpen,
  FolderPlus,
  TriangleAlert,
} from "lucide-react";
import { Checkbox } from "@corbits/react-ui";
import { Menu, MenuItem, MenuTrigger } from "@corbits/react-ui/ui/menu";
import { INFO_DELAY, InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import type { AppFolderIsolation } from "@corbits-builder/schemas/project";
import { wording } from "../../config.ts";
import {
  Fault,
  InlineNote,
  MenuItemLabel,
  MenuPanel,
  MenuTooltip,
  QuietButton,
  uiIconClass,
} from "../primitives.tsx";
import styles from "./folder-row.module.css";
import type { ProjectFolderRow, SandboxChoice } from "./project-folder.ts";

const text = wording.projectFolder;

/** Wording's words between backticks, such as a command, set as code. */
function CodedText({ children }: { children: string }) {
  return children
    .split("`")
    .map((piece, index) =>
      index % 2 === 0 ? piece : <code key={index}>{piece}</code>,
    );
}

const shown = <Check className={uiIconClass} aria-label={wording.shownMark} />;

function FolderControl({
  label,
  path,
  disabled,
  choice,
}: Pick<ProjectFolderRow, "label" | "path" | "disabled" | "choice">) {
  // The same icons as the menu's rows, so the control reads as the row that is chosen.
  const Icon = path === null ? FolderPlus : Folder;
  const words = (
    <>
      <Icon aria-hidden="true" className={uiIconClass} />
      <span className={styles.name}>{label}</span>
    </>
  );
  if (choice === null) {
    const folder = (
      // In the tab order when it has a path to show, which the keyboard reaches by focus.
      <span className={styles.folder} tabIndex={path === null ? undefined : 0}>
        {words}
      </span>
    );
    return path === null ? (
      folder
    ) : (
      <InfoTooltip label={path}>{folder}</InfoTooltip>
    );
  }
  return (
    <Menu>
      <MenuTrigger asChild disabled={disabled}>
        <MenuTooltip label={path} delay={INFO_DELAY}>
          <QuietButton aria-label={text.folderMenu(label)}>
            {words}
            <ChevronDown aria-hidden="true" className={uiIconClass} />
          </QuietButton>
        </MenuTooltip>
      </MenuTrigger>
      <MenuPanel align="start">
        {/* The new folder stays in the menu once another is picked: it is the way back. */}
        <MenuItem
          onSelect={() => {
            if (path !== null) choice.onNewFolder();
          }}
        >
          <MenuItemLabel>
            <span className={styles.option}>
              <FolderPlus aria-hidden="true" className={uiIconClass} />
              {choice.newFolder}
            </span>
            {path === null ? shown : null}
          </MenuItemLabel>
        </MenuItem>
        {path === null ? null : (
          <MenuItem>
            <span className={styles.mode}>
              <MenuItemLabel>
                <span className={styles.option}>
                  <Folder aria-hidden="true" className={uiIconClass} />
                  {label}
                </span>
                {shown}
              </MenuItemLabel>
              <span className={`${styles.modeHint} ${styles.optionHint}`}>
                {path}
              </span>
            </span>
          </MenuItem>
        )}
        <MenuItem onSelect={choice.onPick}>
          <MenuItemLabel>
            <span className={styles.option}>
              <FolderOpen aria-hidden="true" className={uiIconClass} />
              {text.chooseFolder}
            </span>
          </MenuItemLabel>
        </MenuItem>
      </MenuPanel>
    </Menu>
  );
}

const MODES: readonly AppFolderIsolation[] = ["sandbox", "none"];

function SandboxControl({
  isolation,
  onChange,
  sandboxedHint,
  disabled,
}: SandboxChoice & { disabled: boolean }) {
  const { labels, unrestrictedWarning, menu } = text.sandbox;
  const unrestricted = isolation === "none";
  const hints = { sandbox: sandboxedHint, none: unrestrictedWarning };
  return (
    <span
      className={styles.sandbox}
      data-slot="sandbox-control"
      data-unrestricted={unrestricted ? "" : undefined}
    >
      <Menu>
        <MenuTrigger asChild disabled={disabled}>
          <MenuTooltip
            label={unrestricted ? unrestrictedWarning : null}
            delay={INFO_DELAY}
          >
            <QuietButton aria-label={menu(labels[isolation])}>
              {unrestricted ? (
                <TriangleAlert aria-hidden="true" className={uiIconClass} />
              ) : null}
              {labels[isolation]}
              <ChevronDown aria-hidden="true" className={uiIconClass} />
            </QuietButton>
          </MenuTooltip>
        </MenuTrigger>
        <MenuPanel align="start">
          {MODES.map((mode) => (
            <MenuItem
              key={mode}
              onSelect={() => {
                if (mode !== isolation) onChange(mode);
              }}
            >
              <span className={styles.mode}>
                <MenuItemLabel>
                  {labels[mode]}
                  {mode === isolation ? shown : null}
                </MenuItemLabel>
                {hints[mode] === null ? null : (
                  <span className={styles.modeHint}>{hints[mode]}</span>
                )}
              </span>
            </MenuItem>
          ))}
        </MenuPanel>
      </Menu>
    </span>
  );
}

export function FolderRow({
  label,
  path,
  sandbox,
  disabled,
  choice,
  asProject,
  note,
  refusal,
}: ProjectFolderRow) {
  return (
    <div className={styles.row} data-slot="folder-row">
      <div className={styles.line}>
        <span className={styles.choice}>
          <FolderControl
            label={label}
            path={path}
            disabled={disabled}
            choice={choice}
          />
        </span>
        <SandboxControl {...sandbox} disabled={disabled} />
        {asProject === null ? null : (
          <InfoTooltip
            label={<CodedText>{text.asProjectHint}</CodedText>}
            side="bottom"
          >
            <span className={styles.asProject}>
              <Checkbox
                label={text.asProject}
                checked={asProject.checked}
                disabled={disabled}
                onCheckedChange={asProject.onChange}
              />
            </span>
          </InfoTooltip>
        )}
      </div>
      {refusal === null ? null : (
        <div className={styles.said}>
          <Fault>{refusal}</Fault>
        </div>
      )}
      {note === null ? null : (
        <div className={styles.said}>
          <InlineNote>
            <CodedText>{note}</CodedText>
          </InlineNote>
        </div>
      )}
    </div>
  );
}
