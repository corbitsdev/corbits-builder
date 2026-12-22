import type { Size } from "./fit.ts";

export type ShellKind =
  | "phone"
  | "watch"
  | "browser"
  | "window"
  | "menu-bar"
  | "tv"
  | "car"
  | "kiosk"
  | "tablet"
  | "none";

export type Footprint = Size & { readonly left: number; readonly top: number };

/**
 * How much room a shell takes around a screen, in the screen's own pixels, and where the screen
 * sits in it. The layouts only need this to guess how many fit in a row; the shell itself always
 * fits the box it is given, so another drawing of the shells needs no change to the layouts.
 */
export function footprint(
  shell: ShellKind,
  { width, height }: Size,
  on: boolean,
): Footprint {
  const around = (left: number, top: number, right = left, bottom = top) => ({
    width: width + left + right,
    height: height + top + bottom,
    left,
    top,
  });
  if (!on) return around(0, 0);
  switch (shell) {
    case "phone":
      return around(16, 16);
    case "tablet":
      return around(32, 32);
    case "watch":
      return around(30, 74, 36, 74);
    case "browser":
      return around(0, 60, 0, 0);
    case "window":
      return around(0, 44, 0, 0);
    case "menu-bar":
      return around(width * 0.72, 44, width * 0.2, 56);
    case "tv":
      return around(24, 24, 24, 118);
    case "car":
      return around(210, 96, 210, 130);
    case "kiosk":
      return around(76, 150, 76, 330);
    case "none":
      return around(0, 0);
  }
}
