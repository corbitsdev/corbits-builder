import type { SurfaceStatus } from "@corbits-builder/plugin";

// How the room draws a plugin surface's status, in one place for every place that shows one (the
// project sidebar's row and the top-right button), so a status looks the same wherever it shows.
// Its icon is drawn by StatusIcon, beside this file.

/** The tone of the dot after a status, which a failed one also draws its label in. */
export type StatusTone =
  | "neutral"
  | "success"
  | "warning"
  | "needs_you"
  | "destructive";

/** How a status is drawn: in its tone, failed in the theme's destructive one, neutral without one. */
export function statusTone(status: SurfaceStatus | undefined): StatusTone {
  const tone = status?.tone ?? "neutral";
  return tone === "failed" ? "destructive" : tone;
}
