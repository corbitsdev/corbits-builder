import { scope, type } from "arktype";

export const PLUGIN_ENABLED = "enabled";

// An object JSON writes and reads back as itself, which a Date or a Map is not.
const isPlainObject = (value: object) => {
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
};

// A JSON value, the only kind of value a plugin setting holds, so it saves and reads back unchanged.
export const { Json, JsonObject } = scope({
  JsonObject: [{ "[string]": "Json" }, ":", isPlainObject],
  Json: "string | number | boolean | null | Json[] | JsonObject",
}).export();
export type Json = typeof Json.infer;
export type JsonObject = typeof JsonObject.infer;

// The name of a plugin setting; enabled is the one every plugin has, and declares no field for.
export const PluginSettingKey = type(/^[a-z][A-Za-z0-9]*$/);

// How a person edits a setting; a list's identity is an id the interface fills and never shows.
export const PluginSettingControl = type.or(
  { "+": "reject", kind: "'toggle'" },
  {
    "+": "reject",
    kind: "'list'",
    properties: {
      "[string]": { "+": "reject", label: "string > 0", "optional?": "true" },
    },
    "identity?": "string > 0",
  },
);
export type PluginSettingControl = typeof PluginSettingControl.infer;

// What the interface shows: no schema or agent guidance.
export const PluginSettingsDescriptor = type({
  "+": "reject",
  plugin: "string > 0",
  label: "string > 0",
  "description?": "string",
  enabled: "boolean",
  fields: type({
    "+": "reject",
    key: PluginSettingKey,
    label: "string > 0",
    description: "string > 0",
    control: PluginSettingControl,
    default: Json,
  }).array(),
});
export type PluginSettingsDescriptor = typeof PluginSettingsDescriptor.infer;

// A plugin's saved settings by key, enabled among them; a key never saved takes its default.
export const PluginSettingsValue = type({ "[string]": Json });
export type PluginSettingsValue = typeof PluginSettingsValue.infer;

// Settings as the Settings page reads them, with saved keys the declaration no longer accepts.
export const PluginSettingsList = type({
  "+": "reject",
  plugins: PluginSettingsDescriptor.merge({
    saved: {
      "+": "reject",
      value: PluginSettingsValue.or("null"),
      version: "number.integer >= 0",
    },
    invalid: PluginSettingKey.array(),
  }).array(),
});
export type PluginSettingsList = typeof PluginSettingsList.infer;

// Why a value is refused: where in it, as keys and list positions, and the kind of problem.
export const PluginSettingIssue = type({
  "+": "reject",
  path: "(string | number)[]",
  kind: "'required' | 'email' | 'invalid'",
});
export type PluginSettingIssue = typeof PluginSettingIssue.infer;

// Settings as a project's work reads them; a plugin not listed is always on.
export const ResolvedPluginSettings = type({
  "[string]": {
    "+": "reject",
    enabled: "boolean",
    values: PluginSettingsValue,
  },
});
export type ResolvedPluginSettings = typeof ResolvedPluginSettings.infer;

// Work about to start: a plugin's action, for the plan step named when there is one.
export const WorkAdmission = type({
  "+": "reject",
  plugin: "string > 0",
  action: "string > 0",
  "step?": "string > 0",
});
export type WorkAdmission = typeof WorkAdmission.infer;

// Whether that work may start. A refusal says why, and ask names the open plan step the person is
// asked to skip or to replace with what they type.
export const WorkStanding = type.or(
  { "+": "reject", admitted: "true", "settings?": ResolvedPluginSettings },
  {
    "+": "reject",
    admitted: "false",
    hint: "string > 0",
    "ask?": "string > 0",
  },
);
export type WorkStanding = typeof WorkStanding.infer;

/** A record's own value at a key, never an inherited one such as constructor. */
export function ownValue<Value>(
  record: Readonly<Record<string, Value>>,
  key: string,
): Value | undefined {
  if (!Object.hasOwn(record, key)) return undefined;
  return record[key];
}
