/** What the app's menu and the tray's ask of the page, sent on one channel the preload's bridge listens to. */
export const COMMAND_CHANNEL = "app:command";

export type DesktopCommand = "openPreferences" | "newProject";

/** Which workspace the page has open, sent by the page so the app follows that workspace's feed. */
export const FOLLOW_WORKSPACE_CHANNEL = "app:follow-workspace";

/** The project the page should show, sent when the person picks it in the tray or a notification. */
export const OPEN_PROJECT_CHANNEL = "app:open-project";

/** What the tray's panel asks of the app. */
export const TRAY_PANEL_CHANNEL = "app:tray-panel";

export type TrayPanelRequest =
  | { do: "open"; projectId: string }
  | { do: "show" | "new" | "settings" | "quit" }
  | { do: "resize"; height: number };
