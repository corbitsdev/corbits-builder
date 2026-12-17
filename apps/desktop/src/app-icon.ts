/** The icons a person can pick for the app in Preferences; each has a light and a dark drawing. */
export const APP_ICONS = ["blueprint", "whiteout", "wireframe"] as const;

export type AppIcon = (typeof APP_ICONS)[number];

export const DEFAULT_APP_ICON: AppIcon = "blueprint";

export function isAppIcon(value: unknown): value is AppIcon {
  return APP_ICONS.some((icon) => icon === value);
}

/** The channels the preload's bridge calls and the main process answers. */
export const APP_ICON_CHANNEL = {
  get: "app-icon:get",
  set: "app-icon:set",
} as const;
