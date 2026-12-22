import { type, Type, type ArkError } from "arktype";
import {
  Json,
  ownValue,
  PLUGIN_ENABLED,
  PluginSettingControl,
  PluginSettingKey,
  type PluginSettingIssue,
  type PluginSettingsDescriptor,
  type PluginSettingsValue,
  type ResolvedPluginSettings,
} from "@corbits-builder/schemas/plugin-settings";

// What each control can edit; a setting's schema may narrow it, as string.email narrows a string.
const BOOLEAN = type("boolean");
// A setting's line for agents: fixed text, or made from its checked value.
const Guidance = type("string > 0").or(type.instanceOf(Function));
const GuidanceText = type("string > 0 | undefined");
// ArkType's email keyword, so a refused email is told apart from other patterns by its rule.
const EMAIL = type("string.email");

const SettingDeclaration = type({
  "+": "reject",
  label: "string > 0",
  description: "string > 0",
  schema: type.instanceOf(Type),
  default: "unknown",
  control: PluginSettingControl,
  "guidance?": Guidance,
});

// A settings module's default export, checked when the catalog loads it.
export const SettingsDeclaration = type({
  "+": "reject",
  title: "string > 0",
  enabled: "boolean",
  "guidance?": "string > 0",
  fields: type.Record(PluginSettingKey, SettingDeclaration),
});

export type Settings = typeof SettingsDeclaration.infer;
type Field = Settings["fields"][string];
type ListControl = Extract<PluginSettingControl, { kind: "list" }>;

/** Why a plugin's settings cannot load, one line each; none when they can. */
export function settingsProblems(settings: Settings): string[] {
  const problems: string[] = [];
  for (const [key, field] of Object.entries(settings.fields)) {
    if (key === PLUGIN_ENABLED) {
      problems.push(
        `declares ${key}, which is every plugin's own on and off switch`,
      );
      continue;
    }
    const problem = fieldProblem(field);
    if (problem !== undefined) problems.push(`${key} ${problem}`);
  }
  return problems;
}

/** What Settings shows of a plugin's settings, under its handle: words, controls and defaults only. */
export function describeSettings(
  plugin: string,
  settings: Settings,
  description?: string,
): PluginSettingsDescriptor {
  return {
    plugin,
    label: settings.title,
    ...(description !== undefined && description !== "" ? { description } : {}),
    enabled: settings.enabled,
    fields: Object.entries(settings.fields).map(([key, field]) => ({
      key,
      label: field.label,
      description: field.description,
      control: field.control,
      default: Json.assert(field.default),
    })),
  };
}

/** Why a value cannot be saved as this key of a plugin's settings; none when it can. */
export function settingIssues(
  settings: Settings,
  key: string,
  value: Json,
): PluginSettingIssue[] {
  if (key === PLUGIN_ENABLED) {
    if (typeof value === "boolean") return [];
    return [{ path: [], kind: "invalid" }];
  }
  const field = ownValue(settings.fields, key);
  if (field === undefined) return [{ path: [], kind: "invalid" }];
  const checked = field.schema(value);
  if (!(checked instanceof type.errors)) return [];
  return checked
    .flatMap((issue) => issue.flat)
    .map((issue) => ({
      path: issue.path.filter((part) => typeof part !== "symbol"),
      kind: issueKind(issue),
    }));
}

function issueKind(issue: ArkError): PluginSettingIssue["kind"] {
  if (issue.hasCode("required")) return "required";
  if (issue.hasCode("minLength") && issue.rule === 1) return "required";
  if (
    issue.hasCode("pattern") &&
    `/${issue.rule}/${issue.flags}` === EMAIL.expression
  )
    return "email";
  return "invalid";
}

/** The saved keys that a plugin's settings do not accept now: unknown keys and failing values. */
export function invalidSettings(
  settings: Settings,
  saved: PluginSettingsValue | null,
): string[] {
  const invalid: string[] = [];
  if (saved === null) return invalid;
  for (const [key, value] of Object.entries(saved))
    if (settingIssues(settings, key, value).length > 0) invalid.push(key);
  return invalid;
}

/** Whether the plugin is on and each setting's value: the saved one where it is valid, else its default. */
export function resolveSettings(
  settings: Settings,
  saved: PluginSettingsValue | null,
) {
  const values: PluginSettingsValue = {};
  // Each resolution gets its own copy, so no reader can change the declared default for the next.
  for (const [key, field] of Object.entries(settings.fields))
    values[key] = savedOr(
      settings,
      saved,
      key,
      structuredClone(Json.assert(field.default)),
    );
  const enabled = savedOr(settings, saved, PLUGIN_ENABLED, settings.enabled);
  return { enabled: enabled === true, values };
}

/** Whether a person turned this plugin off in Settings; a plugin with no settings is always on. */
export function isTurnedOff(resolved: ResolvedPluginSettings, plugin: string) {
  return ownValue(resolved, plugin)?.enabled === false;
}

/** Each setting's guidance, made only from a value its schema still accepts. */
export function settingsGuidance(
  settings: Settings,
  values: PluginSettingsValue,
): { key: string; label: string; value: Json; guidance: string | undefined }[] {
  const lines = [];
  for (const [key, field] of Object.entries(settings.fields)) {
    const value = ownValue(values, key);
    // A setting that declares no guidance is the interface's alone, so no agent is told of it.
    if (value === undefined || field.guidance === undefined) continue;
    const checked = field.schema(value);
    if (checked instanceof type.errors) continue;
    lines.push({
      key,
      label: field.label,
      value,
      guidance: guidanceOf(field, checked),
    });
  }
  return lines;
}

function guidanceOf(field: Field, value: unknown) {
  const { guidance } = field;
  if (guidance === undefined || typeof guidance === "string") return guidance;
  return GuidanceText.assert(guidance(value));
}

function savedOr(
  settings: Settings,
  saved: PluginSettingsValue | null,
  key: string,
  fallback: Json,
): Json {
  if (saved === null) return fallback;
  const value = ownValue(saved, key);
  if (value === undefined) return fallback;
  if (settingIssues(settings, key, value).length > 0) return fallback;
  return value;
}

function fieldProblem(field: Field) {
  const json = Json(field.default);
  if (json instanceof type.errors)
    return `has a default that is not plain JSON: ${json.summary}`;
  const checked = field.schema(json);
  if (checked instanceof type.errors)
    return `has a default its own schema refuses: ${checked.summary}`;
  const { control } = field;
  if (control.kind === "toggle") {
    if (field.schema.extends(BOOLEAN) && BOOLEAN.extends(field.schema))
      return undefined;
    return "is a toggle, so its schema must be true or false";
  }
  const names = Object.keys(control.properties);
  if (names.length === 0) return "is a list with no properties to edit";
  if (control.identity !== undefined && names.includes(control.identity))
    return `is a list whose identity ${control.identity} the interface fills, so it is not also a property to edit`;
  // Rows read as rejecting extra keys must fit what the control can make.
  if (field.schema.onDeepUndeclaredKey("reject").extends(listShape(control)))
    return undefined;
  return "is a list, so its schema must be an array of rows that hold only its properties, each a string";
}

function listShape(control: ListControl) {
  const row: Record<string, string> = { "+": "reject" };
  for (const [name, property] of Object.entries(control.properties)) {
    if (property.optional === true) row[`${name}?`] = "string";
    else row[name] = "string";
  }
  if (control.identity !== undefined) row[control.identity] = "string";
  return type(row).array();
}
