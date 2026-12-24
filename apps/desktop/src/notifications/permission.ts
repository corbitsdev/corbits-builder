import { createRequire } from "node:module";
import { ipcMain, shell } from "electron";
import { NOTIFICATION_PERMISSION_CHANNEL } from "./permission-channel.ts";

const SYSTEM_SETTINGS =
  "x-apple.systempreferences:com.apple.Notifications-Settings.extension";

export function installNotificationPermission(): void {
  if (process.platform !== "darwin") return;
  // The bundler cannot take a native file in.
  const native: { allowed: () => boolean } = createRequire(import.meta.url)(
    "./notification-permission.node",
  );
  ipcMain.handle(NOTIFICATION_PERMISSION_CHANNEL.allowed, () =>
    native.allowed(),
  );
  ipcMain.handle(NOTIFICATION_PERMISSION_CHANNEL.openSettings, () =>
    shell.openExternal(SYSTEM_SETTINGS),
  );
}
