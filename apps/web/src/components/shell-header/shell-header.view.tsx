import type { KeyboardEvent, MouseEvent } from "react";
import * as Tabs from "@radix-ui/react-tabs";
import {
  CheckCircle2,
  CircleAlert,
  CircleHelp,
  FileCheck,
  House,
  LoaderCircle,
  PanelLeft,
  Settings,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@corbits/react-ui";
import { Tooltip } from "@corbits-builder/plugin-ui/tooltip";
import type { ProjectState } from "@corbits-builder/schemas/notifications";
import { wording } from "../../config.ts";
import { SIDEBAR_ID, SIDEBAR_SHORTCUT } from "../../lib/sidebar-setting.ts";
import styles from "./shell-header.module.css";
import type { ProjectTab, ShellHeaderViewProps } from "./shell-header.types.ts";

export type { ProjectTab, ShellHeaderViewProps } from "./shell-header.types.ts";

// No project id has a colon, so the starting tab's value is never a project's.
const STARTING = ":starting";

/** A document to approve is a page, so its outline differs from a question. */
const STATE_ICONS: Record<ProjectState, LucideIcon> = {
  question: CircleHelp,
  approval: FileCheck,
  error: CircleAlert,
  working: LoaderCircle,
  done: CheckCircle2,
};

/**
 * The row over every page: home, the sidebar's toggle, a tab for each open project, and Settings.
 * In the desktop app it is the window's title bar too, the traffic lights at its start and the
 * window dragged by it.
 */
export function ShellHeaderView({
  current,
  tabs,
  selectedTab,
  startingTab,
  sidebarToggle,
  onHome,
  onSettings,
  onSelectTab,
  onCloseTab,
  tabActionsRef,
}: ShellHeaderViewProps) {
  const selected = tabs.some((tab) => tab.id === selectedTab);
  return (
    <header className={styles.header} data-slot="shell-header">
      <Tooltip label={wording.shell.home} side="bottom">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={styles.button}
          aria-label={wording.shell.home}
          aria-current={current === "home" ? "page" : undefined}
          onClick={onHome}
        >
          <House aria-hidden="true" />
        </Button>
      </Tooltip>
      <div className={styles.sidebarSlot}>
        {sidebarToggle === null ? null : <SidebarToggle {...sidebarToggle} />}
      </div>
      {/* No panels: the page under the header is every tab's content. Manual, so moving along the
          tabs with the arrows doesn't open a project at each step. */}
      <Tabs.Root
        className={styles.tabs}
        value={startingTab === null ? (selectedTab ?? "") : STARTING}
        onValueChange={(value) => {
          if (value !== STARTING) onSelectTab(value);
        }}
        activationMode="manual"
      >
        <Tabs.List
          className={styles.list}
          aria-label={wording.shell.openProjects}
        >
          {tabs.map((tab) => (
            <TabItem
              key={tab.id}
              tab={tab}
              selected={tab.id === selectedTab}
              onClose={() => onCloseTab(tab.id)}
            />
          ))}
          {/* Nothing to close or act on until the project exists; Home leaves the start. */}
          {startingTab === null ? null : (
            <TabItem
              tab={{ id: STARTING, title: startingTab }}
              selected
              onClose={null}
            />
          )}
        </Tabs.List>
      </Tabs.Root>
      {/* A tablist holds only tabs, so the selected tab's actions stand after it, in the tab order
          straight after the tab, and are drawn over the tab's end. */}
      {selected ? (
        <div ref={tabActionsRef} className={styles.tabActions} />
      ) : null}
      <Tooltip label={wording.shell.settings} side="bottom">
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className={styles.button}
          aria-label={wording.shell.settings}
          aria-current={current === "settings" ? "page" : undefined}
          onClick={onSettings}
        >
          <Settings aria-hidden="true" />
        </Button>
      </Tooltip>
    </header>
  );
}

/** Shows and hides the page's sidebar; the shell's model answers its shortcut from anywhere. */
function SidebarToggle({
  open,
  onToggle,
}: NonNullable<ShellHeaderViewProps["sidebarToggle"]>) {
  const label = open ? wording.shell.hideSidebar : wording.shell.showSidebar;
  return (
    <Tooltip label={`${label} (${SIDEBAR_SHORTCUT.words})`} side="bottom">
      <Button
        type="button"
        variant="ghost"
        size="icon"
        className={styles.button}
        aria-label={label}
        aria-pressed={open}
        aria-expanded={open}
        aria-controls={SIDEBAR_ID}
        aria-keyshortcuts={SIDEBAR_SHORTCUT.key}
        onClick={onToggle}
      >
        <PanelLeft aria-hidden="true" />
      </Button>
    </Tooltip>
  );
}

function TabItem({
  tab,
  selected,
  onClose,
}: {
  tab: ProjectTab;
  selected: boolean;
  /** Null for a tab that cannot close. */
  onClose: (() => void) | null;
}) {
  const closeOnKey = (event: KeyboardEvent) => {
    if (onClose === null) return;
    if (event.key !== "Delete" && event.key !== "Backspace") return;
    event.preventDefault();
    onClose();
  };
  // The middle button closes, as in a browser; held down it would start autoscroll instead.
  const holdMiddle = (event: MouseEvent) => {
    if (event.button === 1) event.preventDefault();
  };
  const closeOnMiddle = (event: MouseEvent) => {
    if (event.button === 1) onClose?.();
  };
  const StateIcon = tab.state && STATE_ICONS[tab.state];
  const name =
    tab.state === undefined
      ? undefined
      : wording.shell.tabState[tab.state](tab.title);
  return (
    <div
      className={styles.tab}
      data-selected={selected ? "" : undefined}
      onMouseDown={holdMiddle}
      onAuxClick={closeOnMiddle}
    >
      <Tabs.Trigger
        value={tab.id}
        className={styles.trigger}
        title={name ?? tab.title}
        aria-label={name}
        // There is no panel for it to name.
        aria-controls={undefined}
        onKeyDown={closeOnKey}
      >
        <span className={styles.label} data-overflow="fade">
          {tab.title}
        </span>
        {/* Hidden from screen readers: the tab's name says it. */}
        {StateIcon === undefined ? null : (
          <StateIcon
            className={styles.mark}
            data-mark={tab.state}
            aria-hidden="true"
          />
        )}
      </Tabs.Trigger>
      {/* A tablist holds only tabs, so the close is for the pointer alone; the keyboard closes a
          tab with Delete. */}
      {onClose === null ? null : (
        <button
          type="button"
          className={styles.tabButton}
          aria-hidden="true"
          tabIndex={-1}
          title={wording.shell.closeTab(tab.title)}
          onMouseDown={(event) => event.preventDefault()}
          onClick={onClose}
        >
          <X />
        </button>
      )}
    </div>
  );
}
