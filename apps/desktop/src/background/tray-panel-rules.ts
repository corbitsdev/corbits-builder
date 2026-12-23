// Kept apart from tray-panel.ts, which needs a running Electron, so that a test can load it.
import type { Point, Rectangle, Size } from "electron";
import { ProjectStanding } from "@corbits-builder/schemas/notifications";

/** What the tray's panel asks of the app. */
export type TrayPanelRequest = typeof PanelRequest.infer;

const MARGIN = 8;
const MIN_HEIGHT = 120;
const MAX_HEIGHT = 520;
const Project = ProjectStanding.pick("projectId");
const PanelRequest = Project.merge({ do: "'open'" })
  .or(
    Project.merge({
      do: "'answer'",
      choice: ProjectStanding.get("choice").exclude("undefined"),
      label: "string",
    }),
  )
  .or({ do: "'feed' | 'show' | 'new' | 'settings' | 'quit'" })
  .or({ do: "'resize'", height: "number" })
  .onUndeclaredKey("delete");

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
  if (!PanelRequest.allows(message)) return undefined;
  const request = PanelRequest.assert(message);
  if (request.do === "resize") {
    if (!Number.isFinite(request.height)) return undefined;
    const height = Math.max(MIN_HEIGHT, Math.min(request.height, MAX_HEIGHT));
    return { do: "resize", height: Math.round(height) };
  }
  return request.do !== "answer" ||
    request.choice.options.some(({ label }) => label === request.label)
    ? request
    : undefined;
}
