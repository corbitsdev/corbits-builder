import { coreWording } from "./config/core-wording.ts";
import { settingsWording } from "./config/settings-wording.ts";
import { workspaceWording } from "./config/workspace-wording.ts";

export { IMPORTED_PROJECT_LEAD, productName } from "./config/shared.ts";

export const wording = {
  ...coreWording,
  ...workspaceWording,
  ...settingsWording,
} as const;

export type SettingsTab = keyof typeof wording.settings.tab;
