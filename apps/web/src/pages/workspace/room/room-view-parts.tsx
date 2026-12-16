import {
  ChevronDown,
  CloudAlert,
  CloudCheck,
  CloudOff,
  CloudSync,
  CloudUpload,
  type LucideIcon,
} from "lucide-react";
import { Button as UiButton, ConversationEmptyState } from "@corbits/react-ui";
import type { ScreenStatus } from "@corbits-builder/plugin";
import { wording } from "../../../config.ts";
import styles from "./index.module.css";

export type TabStatus = ScreenStatus & { tab: string; onOpen: () => void };

const STATUS_ICONS: Record<NonNullable<TabStatus["icon"]>, LucideIcon> = {
  "cloud-upload": CloudUpload,
  "cloud-sync": CloudSync,
  "cloud-check": CloudCheck,
  "cloud-alert": CloudAlert,
  "cloud-off": CloudOff,
};

const isDesignTab = (tab: string | null | undefined) =>
  tab !== null &&
  tab !== undefined &&
  (tab === "design" ||
    tab === "design_option" ||
    tab.startsWith("design_option:"));

export function EmptyConversation({
  empty,
}: {
  empty: "archived" | "new" | null;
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
        description={wording.conversation.emptyLead}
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
      data-size="sm"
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
      {tabStatus.map(({ tab, label, mark, icon, tone, onOpen }) => {
        const Icon = icon === undefined ? null : STATUS_ICONS[icon];
        const dot = tone ?? (mark === "needs_you" ? "needs_you" : undefined);
        return (
          <UiButton
            key={tab}
            type="button"
            variant="secondary"
            className={styles.control}
            data-mark={mark}
            aria-label={wording.conversation.tabStatus(tab, label)}
            title={wording.conversation.openTab(tab)}
            onClick={() => onOpen()}
          >
            {Icon === null ? null : <Icon aria-hidden="true" />}
            {label}
            {dot === undefined ? null : (
              <span className={styles.dot} data-tone={dot} aria-hidden="true" />
            )}
          </UiButton>
        );
      })}
    </div>
  );
}
