import { ChevronDown } from "lucide-react";
import { Button as UiButton, ConversationEmptyState } from "@corbits/react-ui";
import type {
  AppFolderIsolation,
  SurfaceStatusIcon,
} from "@corbits-builder/schemas/project";
import { wording } from "../../../config.ts";
import { StatusIcon } from "../screens/status-icon.tsx";
import type { StatusTone } from "../screens/surface-status.ts";
import styles from "./index.module.css";

/** A plugin tab as the top right lists it: where it stands, or else its name, and the way to open it. */
export type TabStatus = {
  tab: string;
  label: string;
  icon: SurfaceStatusIcon | undefined;
  tone: StatusTone;
  onOpen: () => void;
};

const isDesignTab = (tab: string | null | undefined) =>
  tab !== null &&
  tab !== undefined &&
  (tab === "design" ||
    tab === "design_option" ||
    tab.startsWith("design_option:"));

/** A folder project's folder as a new conversation names it. */
export type EmptyFolder = {
  path: string;
  isolation: AppFolderIsolation;
  git: boolean;
};

// One line of text, since the empty state sets its lead in a paragraph of its own.
function folderLead({ path, isolation, git }: EmptyFolder): string {
  const text = wording.folderProject;
  return [
    text.working(path),
    ...(isolation === "none" ? [text.unsandboxed] : []),
    ...(git ? [] : [text.noGit]),
  ].join(" ");
}

export function EmptyConversation({
  empty,
  folder,
}: {
  empty: "archived" | "new" | null;
  folder?: EmptyFolder | undefined;
}) {
  if (empty === "archived")
    return (
      <ConversationEmptyState
        title={wording.archivedProject.conversationTitle}
        description={wording.archivedProject.conversationLead}
      />
    );
  if (empty === "new")
    return (
      <ConversationEmptyState
        title={wording.conversation.empty}
        description={
          folder === undefined
            ? wording.conversation.emptyLead
            : folderLead(folder)
        }
      />
    );
  return null;
}

export function overlayCloseLabel(args: {
  coverKind: "space" | "project";
  sideShows: string | null | undefined;
  paneShown: string | null | undefined;
}): string {
  const tab = args.coverKind === "space" ? args.sideShows : args.paneShown;
  return isDesignTab(tab)
    ? wording.conversation.closeDesign
    : wording.conversation.closeOverlay;
}

/** Shuts the view over the conversation, aligned with the room's top navigation row. Drawn as the
    page's own small outline buttons are, such as Download, an X named for a screen reader. */
export function BackToChat({
  label = wording.conversation.closeOverlay,
  onClose,
}: {
  label?: string | undefined;
  onClose: () => void;
}) {
  return (
    <UiButton
      type="button"
      size="sm"
      variant="outline"
      className={styles.close}
      data-slot="room-overlay-close"
      aria-label={label}
      title={wording.conversation.closeOverlayHint(label)}
      onClick={onClose}
    >
      <ChevronDown aria-hidden="true" />
    </UiButton>
  );
}

/** Each plugin tab's status, as a button that opens the tab. */
export function TabStatusControls({
  tabStatus,
  className,
}: {
  tabStatus: readonly TabStatus[];
  className: string | undefined;
}) {
  if (tabStatus.length === 0) return null;
  return (
    <div className={className}>
      {tabStatus.map(({ tab, label, icon, tone, onOpen }) => {
        return (
          <UiButton
            key={tab}
            type="button"
            size="sm"
            variant="secondary"
            className={styles.control}
            data-tone={tone}
            aria-label={wording.conversation.tabStatus(tab, label)}
            title={wording.conversation.openTab(tab)}
            onClick={() => onOpen()}
          >
            <StatusIcon icon={icon} />
            {label}
            <span className={styles.dot} data-tone={tone} aria-hidden="true" />
          </UiButton>
        );
      })}
    </div>
  );
}
