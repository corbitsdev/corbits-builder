import { useTrayPanel } from "./tray-panel.model.ts";
import { TrayPanelView } from "./tray-panel.view.tsx";

export function TrayPanel() {
  return <TrayPanelView {...useTrayPanel()} />;
}
