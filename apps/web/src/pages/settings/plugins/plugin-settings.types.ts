import type { PluginListRow } from "./plugin-settings-list.tsx";

/** How the last save of a plugin's settings went. */
export type PluginSave = "saving" | "saved" | "failed";

export type PluginFieldControl =
  | { kind: "toggle"; on: boolean }
  | { kind: "list"; rows: readonly PluginListRow[] };

export type PluginField = {
  key: string;
  label: string;
  description: string;
  control: PluginFieldControl;
  problem: string | null;
};

export type PluginGroup = {
  plugin: string;
  label: string;
  description?: string;
  enabled: boolean;
  enabledProblem: string | null;
  save: PluginSave | null;
  incomplete: boolean;
  fields: readonly PluginField[];
};

export type PluginSettingsViewProps = {
  plugins: readonly PluginGroup[] | null;
  fault: string | null;
  onRetryRead: () => void;
  onToggle: (plugin: string, key: string, on: boolean) => void;
  onRowText: (
    plugin: string,
    key: string,
    row: string,
    property: string,
    text: string,
  ) => void;
  onAddRow: (plugin: string, key: string) => string;
  onRemoveRow: (plugin: string, key: string, row: string) => void;
};
