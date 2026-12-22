import type { Ref } from "react";
import type { ProjectStanding } from "@corbits-builder/schemas/notifications";

export type TrayPanelViewProps = {
  /** The workspace's projects; null while they are read, "signedOut" when there is no one to read them for. */
  projects: readonly ProjectStanding[] | "signedOut" | null;
  /** By question: an answer on its way, or one the server did not take. */
  sent: Readonly<Record<string, "sending" | "failed">>;
  /** Answers a project's open choice with the option of that label. */
  onAnswer: (project: ProjectStanding, label: string) => void;
  onShow: () => void;
  onOpen: (projectId: string) => void;
  onNewProject: () => void;
  onSettings: () => void;
  onQuit: () => void;
  /** Takes the panel's element, whose height the window follows. */
  panelRef?: Ref<HTMLDivElement> | undefined;
};
