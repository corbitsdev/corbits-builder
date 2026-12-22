import { createRequire } from "node:module";
import { nativeTheme, type BrowserWindow } from "electron";

/** The looks the tray panel can take, while one is being chosen on a Mac. */
export const MATERIALS = [
  "glass",
  "clear glass",
  "tinted glass",
  "menu",
  "popover",
] as const;
export type Material = (typeof MATERIALS)[number];

type LiquidGlass = {
  addView(
    handle: Buffer,
    options: { cornerRadius: number; tintColor?: string },
  ): number;
  unstable_setVariant(id: number, variant: number): void;
};

/** The system's clear glass. The package marks the call that sets it unstable. */
const CLEAR = 1;

/**
 * Lays a material behind a window's page: one of the system's older ones, or the glass of
 * macOS 26. Electron has no option for the glass, so that view comes from a package that installs
 * only on macOS; where it is absent the popover material stands in.
 */
export function dress(
  window: BrowserWindow,
  material: Material,
  cornerRadius: number,
): void {
  if (material === "menu" || material === "popover") {
    window.setVibrancy(material);
    return;
  }
  try {
    // Required at run time, from beside the built file: bundled, it could not find its binary.
    const glass: LiquidGlass = createRequire(import.meta.url)(
      "electron-liquid-glass",
    );
    // An even ground under the words, so what is behind the panel does not show as blotches.
    const tint = nativeTheme.shouldUseDarkColors ? "#00000066" : "#FFFFFF66";
    const id = glass.addView(window.getNativeWindowHandle(), {
      cornerRadius,
      ...(material === "tinted glass" && { tintColor: tint }),
    });
    if (id < 0) throw new Error("the package's native part did not load");
    if (material === "clear glass") glass.unstable_setVariant(id, CLEAR);
    window.invalidateShadow();
  } catch (cause) {
    console.warn("The tray panel has no system glass:", cause);
    window.setVibrancy("popover");
  }
}
