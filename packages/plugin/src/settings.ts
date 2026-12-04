import type { Type } from "arktype";
import type { PluginSettingControl } from "@corbits-builder/schemas/plugin-settings";

/** One setting as a plugin writes it, typed by its schema so its default and guidance fit it. */
export type SettingField<Schema extends Type> = {
  label: string;
  description: string;
  schema: Schema;
  default: Schema["infer"];
  control: PluginSettingControl;
  guidance?: string | ((value: Schema["infer"]) => string | undefined);
};

/** A plugin's settings as it writes them, each field typed by its own schema. */
export type SettingsInput<Schemas extends Record<string, Type>> = {
  title: string;
  enabled: boolean;
  guidance?: string;
  fields: { [Key in keyof Schemas]: SettingField<Schemas[Key]> };
};

/** A plugin's settings, the default export of the module its manifest names as pluginSettings. */
export function defineSettings<Schemas extends Record<string, Type>>(
  settings: SettingsInput<Schemas>,
) {
  return settings;
}
