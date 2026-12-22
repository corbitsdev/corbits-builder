import { createRequire } from "node:module";
import type { BrowserWindow } from "electron";

type LiquidGlass = {
  addView(handle: Buffer, options: { cornerRadius: number }): number;
};

/**
 * Puts the glass of macOS 26 behind a window's page. Electron has no option for it, so the view
 * comes from a package that installs only on macOS. False where there is no glass to put: another
 * system, or an app packed without the package.
 */
export function glassBehind(
  window: BrowserWindow,
  cornerRadius: number,
): boolean {
  try {
    // Required at run time, from beside the built file: bundled, it could not find its binary.
    const glass: LiquidGlass = createRequire(import.meta.url)(
      "electron-liquid-glass",
    );
    return glass.addView(window.getNativeWindowHandle(), { cornerRadius }) >= 0;
  } catch (cause) {
    console.warn("The tray panel has no system glass:", cause);
    return false;
  }
}
