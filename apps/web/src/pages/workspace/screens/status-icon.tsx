import {
  CloudAlert,
  CloudCheck,
  CloudOff,
  CloudSync,
  CloudUpload,
  Puzzle,
  type LucideIcon,
} from "lucide-react";
import type { SurfaceStatusIcon } from "@corbits-builder/schemas/project";

// Each icon a plugin surface's status may name, drawn the same wherever the status shows.
const ICONS = {
  "cloud-upload": CloudUpload,
  "cloud-sync": CloudSync,
  "cloud-check": CloudCheck,
  "cloud-alert": CloudAlert,
  "cloud-off": CloudOff,
} as const satisfies Record<SurfaceStatusIcon, LucideIcon>;

/** The icon that leads a status: the one it names, else the mark of a plugin's tab. */
export function StatusIcon({
  icon,
  className,
}: {
  icon: SurfaceStatusIcon | undefined;
  className?: string | undefined;
}) {
  const Icon = icon === undefined ? Puzzle : ICONS[icon];
  return <Icon className={className} aria-hidden="true" />;
}
