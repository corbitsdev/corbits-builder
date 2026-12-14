import {
  CloudAlert,
  CloudCheck,
  CloudOff,
  CloudSync,
  CloudUpload,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button as UiButton, ConversationEmptyState } from "@corbits/react-ui";
import type { ScreenStatus } from "@corbits-builder/plugin";
import { wording } from "../../../config.ts";
import type { ProjectSidebarViewProps } from "../sidebar/project-sidebar.view.tsx";
import styles from "./index.module.css";

export type TabStatus = ScreenStatus & { tab: string; onOpen: () => void };

const STATUS_ICONS: Record<NonNullable<TabStatus["icon"]>, LucideIcon> = {
  "cloud-upload": CloudUpload,
  "cloud-sync": CloudSync,
  "cloud-check": CloudCheck,
  "cloud-alert": CloudAlert,
  "cloud-off": CloudOff,
};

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

/** Shuts the view over the conversation like a full-screen modal, in the corner people look for. */
export function BackToChat({ onClose }: { onClose: () => void }) {
  return (
    <UiButton
      type="button"
      size="icon"
      variant="ghost"
      className={styles.close}
      aria-label={wording.conversation.backToChat}
      title={wording.conversation.backToChatHint}
      onClick={onClose}
    >
      <X size={18} aria-hidden="true" />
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

/** The sidebar, telling the room which tab each of its steps, files and rows opens before it opens it. */
export function openingFrom(
  sidebar: ProjectSidebarViewProps,
  opening: (tab: string) => void,
): ProjectSidebarViewProps {
  const { files, plan, sections } = sidebar;
  return {
    ...sidebar,
    sections:
      sections === undefined
        ? undefined
        : {
            ...sections,
            onOpen: (tab) => {
              opening(tab);
              sections.onOpen(tab);
            },
          },
    plan: {
      ...plan,
      onOpenStep: (id, tab) => {
        opening(tab);
        plan.onOpenStep(id, tab);
      },
    },
    files:
      files === undefined
        ? undefined
        : {
            ...files,
            onOpen: (tab) => {
              opening(tab);
              files.onOpen(tab);
            },
          },
  };
}
