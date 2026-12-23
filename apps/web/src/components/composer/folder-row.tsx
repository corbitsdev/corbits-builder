import {
  Check,
  ChevronDown,
  Folder,
  FolderOpen,
  FolderPlus,
  Info,
  TriangleAlert,
} from "lucide-react";
import { Checkbox } from "@corbits/react-ui";
import { Menu, MenuItem, MenuTrigger } from "@corbits/react-ui/ui/menu";
import { INFO_DELAY, InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import { SANDBOX_MODES, wording } from "../../config.ts";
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
import {
  folderName,
  type FolderChoice,
  type ProjectFolderRow,
  type SandboxChoice,
  type SettledFolder,
} from "./project-folder.ts";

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

type FolderShown = Pick<ProjectFolderRow, "label" | "path">;

/** The same icons as the menu's rows, so the menu's button reads as the row that is chosen. */
function FolderWords({ label, path }: FolderShown) {
  const Icon = path === null ? FolderPlus : Folder;
  return (
    <>
      <Icon aria-hidden="true" className={uiIconClass} />
      <span className={styles.name}>{label}</span>
    </>
  );
}

/** A folder that can't be changed here. */
function FolderName({ label, path }: FolderShown) {
  const words = <FolderWords label={label} path={path} />;
  if (path === null) return <span className={styles.folder}>{words}</span>;
  return (
    <InfoTooltip label={path}>
      {/* In the tab order, since the keyboard reaches the path by focus. */}
      <span className={styles.folder} tabIndex={0}>
        {words}
      </span>
    </InfoTooltip>
  );
}

function FolderMenu({
  label,
  path,
  disabled,
  choice,
}: FolderShown & { disabled: boolean; choice: FolderChoice }) {
  return (
    <Menu>
      <MenuTrigger asChild disabled={disabled}>
        <MenuTooltip label={path} delay={INFO_DELAY}>
          <QuietButton aria-label={text.folderMenu(label)}>
            <FolderWords label={label} path={path} />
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

function SandboxControl({
  isolation,
  onChange,
  sandboxedHint,
  disabled = false,
}: SandboxChoice & { disabled?: boolean }) {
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
          {SANDBOX_MODES.map((mode) => (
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

/** The row under a folder project's own prompt box. */
export function SettledFolderRow({ path, sandbox }: SettledFolder) {
  return (
    <div className={styles.row} data-slot="folder-row">
      <div className={styles.line}>
        <span className={styles.choice}>
          <FolderName label={folderName(path)} path={path} />
        </span>
        <SandboxControl {...sandbox} />
      </div>
    </div>
  );
}

/** The row under the home page's prompt box. */
export function FolderRow({
  label,
  path,
  sandbox,
  disabled,
  choice,
  asProject,
  analyze,
  notes,
  refusal,
}: ProjectFolderRow) {
  return (
    <div className={styles.row} data-slot="folder-row">
      <div className={styles.line}>
        <span className={styles.choice}>
          {choice === null ? (
            <FolderName label={label} path={path} />
          ) : (
            <FolderMenu
              label={label}
              path={path}
              disabled={disabled}
              choice={choice}
            />
          )}
        </span>
        {sandbox === null ? null : (
          <SandboxControl {...sandbox} disabled={disabled} />
        )}
        {asProject === null ? null : (
          <span className={styles.asProject}>
            <Checkbox
              label={text.asProject}
              checked={asProject.checked}
              disabled={disabled}
              onCheckedChange={asProject.onChange}
            />
          </span>
        )}
        {analyze === null ? null : (
          <span className={styles.asProject}>
            <Checkbox
              label={text.analyze}
              checked={analyze.checked}
              disabled={disabled}
              onCheckedChange={analyze.onChange}
            />
            <InfoTooltip
              label={text.analyzeInfo}
              triggerLabel={text.aboutAnalyze}
            />
          </span>
        )}
      </div>
      {refusal === null ? null : (
        <div className={styles.said}>
          <Fault>{refusal}</Fault>
        </div>
      )}
      {notes.length === 0 ? null : (
        <div className={styles.notes}>
          <Info aria-hidden="true" />
          <div>
            {notes.map((note) => (
              <InlineNote key={note}>
                <CodedText>{note}</CodedText>
              </InlineNote>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}
