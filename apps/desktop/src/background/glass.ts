import { createRequire } from "node:module";
import type { BrowserWindow } from "electron";

type LiquidGlass = {
  addView(handle: Buffer, options: { cornerRadius: number }): number;
};

/**
 * Lays the glass of macOS 26 behind a window's page. Electron has no option for it, so the view
 * comes from a package that installs only on macOS; where it is absent the popover material
 * stands in.
 */
export function dress(window: BrowserWindow, cornerRadius: number): void {
  try {
    // Required at run time, from beside the built file: bundled, it could not find its binary.
    const glass: LiquidGlass = createRequire(import.meta.url)(
      "electron-liquid-glass",
    );
    const id = glass.addView(window.getNativeWindowHandle(), { cornerRadius });
    if (id < 0) throw new Error("the package's native part did not load");
    window.invalidateShadow();
  } catch (cause) {
    console.warn("The tray panel has no system glass:", cause);
    window.setVibrancy("popover");
  }
}
