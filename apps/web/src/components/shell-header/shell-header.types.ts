import type { Ref } from "react";
import type { ProjectState } from "@corbits-builder/schemas/notifications";

/** What a tab marks: work under way has no mark. */
export type TabState = Exclude<ProjectState, "working">;

/** A project open as a tab in the shell's header. */
export type ProjectTab = {
  id: string;
  title: string;
  /** Where it stands, drawn as an icon; left out, the tab is its title alone. */
  state?: TabState | undefined;
};

export type ShellHeaderViewProps = {
  /** The page on screen, when the header has a button for it, which is marked. */
  current: "home" | "settings" | null;
  /** The open projects, in their order. */
  tabs: readonly ProjectTab[];
  /** The tab of the project on screen; null on every other page. */
  selectedTab: string | null;
  /**
   * The title of the project being started, whose tab stands last and selected until it exists;
   * null while none is.
   */
  startingTab: string | null;
  /**
   * The sidebar's toggle, before Home; null where the page has no sidebar, and its place is kept
   * empty so Home and the tabs stay put.
   */
  sidebarToggle: { open: boolean; onToggle: () => void } | null;
  onHome: () => void;
  onSettings: () => void;
  onSelectTab: (projectId: string) => void;
  onCloseTab: (projectId: string) => void;
  /** Takes the selected tab's slot for the page's actions as it comes and goes. */
  tabActionsRef?: Ref<HTMLDivElement> | undefined;
};
