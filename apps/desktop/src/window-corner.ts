/**
 * The corner radius, in points, macOS gives a window with a hidden inset title bar. Neither macOS
 * nor Electron reports it, so it is read off each release: the page rounds its surfaces' feet to
 * this less their inset, so they sit concentric with the window's corners.
 */
const RADII: readonly { from: number; radius: number }[] = [
  // Measured on macOS 27.0.1, a 1280pt window captured without its shadow.
  { from: 26, radius: 17 },
];

/** Big Sur through Sequoia. */
const EARLIER_RADIUS = 10;

/** The radius for a macOS release such as `"27.0.1"`; newer releases take the newest known. */
export function windowCornerRadius(systemVersion: string): number {
  const major = Number.parseInt(systemVersion, 10);
  return RADII.find((entry) => major >= entry.from)?.radius ?? EARLIER_RADIUS;
}

/** The switch the preload reads it from, as sandboxed pages see only their arguments. */
export const WINDOW_RADIUS_SWITCH = "--window-radius=";
