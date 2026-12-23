import { ipcMain, Notification, session } from "electron";
import { place, type Target } from "@corbits-builder/schemas/notifications";
import {
  FOLLOW_WORKSPACE_CHANNEL,
  TRY_NOTIFICATION_CHANNEL,
} from "../commands.ts";
import { followFeed } from "./feed.ts";
import { trayTarget } from "../background/tray.ts";
import type { Answer } from "../background/tray-menu.ts";
import { focusedAppWindow } from "../background/tray-panel.ts";

/**
 * Follows the feed of the workspace the page has open and tells each target: the tray's item and
 * the system's notifications.
 */
export function installNotifications(
  app: Omit<Parameters<typeof trayTarget>[0], "answer">,
): void {
  /** The address of the workspace the page has open. */
  let workspace: string | undefined;
  let stop: (() => void) | undefined;
  const answer: Answer = async (projectId, choice, label) => {
    try {
      const response = await session.defaultSession.fetch(
        `${workspace}/projects/${encodeURIComponent(projectId)}/answers`,
        {
          method: "POST",
          headers: {
            accept: "application/json",
            "content-type": "application/json",
          },
          body: JSON.stringify({
            questionId: choice.questionId,
            answer: { answers: { [choice.promptId]: [label] } },
          }),
        },
      );
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return true;
    } catch (cause) {
      console.warn(`The answer from the tray was not sent: ${String(cause)}`);
      return false;
    }
  };

  const targets: Target[] = [
    trayTarget({ ...app, answer }),
    place(
      "computer",
      ({ title, body, projectId }) => {
        const shown = new Notification({ title, body });
        shown.on("click", () => app.openProject(projectId));
        shown.show();
        return () => shown.close();
      },
      () => focusedAppWindow() !== undefined,
    ),
  ];
  const tell: Target = (feed) => {
    for (const target of targets) target(feed);
  };

  // macOS asks the person to allow notifications at the first use of Notification. Left to the first
  // notice, the question would come while they are away.
  ipcMain.on(TRY_NOTIFICATION_CHANNEL, () => {
    new Notification({
      title: "Notifications are on",
      body: "This is where Builder reaches you.",
    }).show();
  });

  ipcMain.on(FOLLOW_WORKSPACE_CHANNEL, (_event, tenantId: unknown) => {
    const origin = app.origin();
    stop?.();
    if (typeof tenantId !== "string" || origin === undefined) {
      // Signed out: a workspace the person left must not stay on show.
      workspace = undefined;
      tell(undefined);
      return;
    }
    workspace = `${origin}/api/tenants/${encodeURIComponent(tenantId)}`;
    stop = followFeed({
      fetch: (address, init) => session.defaultSession.fetch(address, init),
      url: `${workspace}/notifications`,
      onFeed: tell,
    });
  });
}
