/** What the app's menu and the tray's ask of the page, sent on one channel the preload's bridge listens to. */
export const COMMAND_CHANNEL = "app:command";

export type DesktopCommand = "openPreferences" | "newProject";

/** Which workspace the page has open, sent by the page so the app follows that workspace's feed. */
export const FOLLOW_WORKSPACE_CHANNEL = "app:follow-workspace";

/** Asks for one notification now, sent by the page when the person accepts its offer. */
export const TRY_NOTIFICATION_CHANNEL = "app:try-notification";

/** The project the page should show, sent when the person picks it in the tray or a notification. */
export const OPEN_PROJECT_CHANNEL = "app:open-project";

/** The open workspace's feed, sent to the tray's panel; undefined once signed out. */
export const TRAY_FEED_CHANNEL = "app:tray-feed";

/** What the tray's panel asks of the app. */
export const TRAY_PANEL_CHANNEL = "app:tray-panel";

export type { TrayPanelRequest } from "./background/tray-panel-rules.ts";
