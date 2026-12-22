// Kept apart from tray-panel.ts, which needs a running Electron, so that a test can load it.
import type { Point, Rectangle, Size } from "electron";
import type { TrayPanelRequest } from "./commands.ts";

const MARGIN = 8;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 520;

/** Centred under the tray item, moved sideways where it would leave the work area. */
export function panelPosition(
  trayBounds: Rectangle,
  panelSize: Size,
  workArea: Rectangle,
): Point {
  const centred = trayBounds.x + (trayBounds.width - panelSize.width) / 2;
  const left = workArea.x + MARGIN;
  const right = workArea.x + workArea.width - panelSize.width - MARGIN;
  return {
    x: Math.round(Math.max(left, Math.min(centred, right))),
    y: Math.max(trayBounds.y + trayBounds.height, workArea.y),
  };
}

/** What the page asked for, or nothing when the message is not one it may send. */
export function panelRequest(message: unknown): TrayPanelRequest | undefined {
  if (typeof message !== "object" || message === null || !("do" in message))
    return undefined;
  switch (message.do) {
    case "show":
    case "new":
    case "settings":
    case "quit":
      return { do: message.do };
    case "open":
      return "projectId" in message &&
        typeof message.projectId === "string" &&
        message.projectId !== ""
        ? { do: "open", projectId: message.projectId }
        : undefined;
    case "resize":
      return "height" in message &&
        typeof message.height === "number" &&
        Number.isFinite(message.height)
        ? {
            do: "resize",
            height: Math.round(
              Math.max(MIN_HEIGHT, Math.min(message.height, MAX_HEIGHT)),
            ),
          }
        : undefined;
    default:
      return undefined;
  }
}
