import { useRef, useState } from "react";
import { toast } from "sonner";
import { type } from "arktype";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ProductApiError } from "@corbits-builder/client";
import {
  JsonObject,
  PLUGIN_ENABLED,
  PluginSettingIssue,
  ownValue,
  type Json,
  type PluginSettingControl,
  type PluginSettingsList,
  type PluginSettingsValue,
} from "@corbits-builder/schemas/plugin-settings";
import { wording } from "../../config.ts";
import { productClient, refusalBody } from "../../api/transport.ts";
import { workspaceTenantId } from "../../api/auth.ts";
import { humanFault } from "../../human-fault.ts";
import { pluginSettingsQuery } from "../../queries/plugin-settings.ts";
import type {
  PluginField,
  PluginFieldControl,
  PluginGroup,
  PluginListRow,
  PluginSave,
  PluginSettingsViewProps,
} from "./plugin-settings.view.tsx";

const copy = wording.settings.plugins;

// The hub's refusal of a value its plugin does not accept, naming the setting and where it fails.
const RejectedSetting = type({
  code: "'invalid_plugin_setting'",
  key: "string",
  problems: PluginSettingIssue.array(),
});

// Each kind of problem in the words a person acts on.
const REASONS: Record<PluginSettingIssue["kind"], string> = {
  required: copy.required,
  email: copy.email,
  invalid: copy.notAccepted,
};

const CellPath = type(["number", "string"]);

type Entry = PluginSettingsList["plugins"][number];
type Saved = Entry["saved"];
type ListControl = Extract<PluginSettingControl, { kind: "list" }>;
/** A change the hub does not have yet; an incomplete one waits for its list's required text. */
type Edit = { value: Json; complete: boolean };
type Edits = ReadonlyMap<string, ReadonlyMap<string, Edit>>;
/** A refused value's problems in plain words: on the whole setting, and on each list box by row and property. */
type Refusal = { setting: string | null; cells: ReadonlyMap<string, string> };
/** What a list's boxes show: the boxes the hub refused, and whether empty required boxes block the save. */
type CellProblems = { refused: ReadonlyMap<string, string>; waits: boolean };
type SaveRecord = {
  save: PluginSave;
  refused?: { key: string; refusal: Refusal };
};

const NOTHING_REFUSED: Refusal = { setting: null, cells: new Map() };

/** Reads the workspace's plugin settings and saves each plugin's changes in order. */
export function usePluginSettings(): PluginSettingsViewProps {
  const queryClient = useQueryClient();
  const query = useQuery(pluginSettingsQuery);
  // Saves read the newest changes from here; drawing reads the copy in state.
  const editsRef = useRef(new Map<string, Map<string, Edit>>());
  const [edits, setEdits] = useState<Edits>(new Map());
  const [saves, setSaves] = useState<ReadonlyMap<string, SaveRecord>>(
    new Map(),
  );
  const queues = useRef(new Map<string, Promise<void>>());

  const publishEdits = () => {
    const copied = new Map<string, ReadonlyMap<string, Edit>>();
    for (const [plugin, held] of editsRef.current)
      copied.set(plugin, new Map(held));
    setEdits(copied);
  };
  const editsOf = (plugin: string) => {
    let held = editsRef.current.get(plugin);
    if (held === undefined) {
      held = new Map<string, Edit>();
      editsRef.current.set(plugin, held);
    }
    return held;
  };
  const setSave = (plugin: string, record: SaveRecord) =>
    setSaves((current) => new Map(current).set(plugin, record));
  const entryOf = (plugin: string) =>
    queryClient
      .getQueryData(pluginSettingsQuery.queryKey)
      ?.plugins.find((entry) => entry.plugin === plugin);

  // Never steps back to an older version, so a slow read cannot undo a newer save.
  const adopt = async (
    plugin: string,
    saved: Saved,
    cleared: ReadonlySet<string>,
  ) => {
    await queryClient.cancelQueries({
      queryKey: pluginSettingsQuery.queryKey,
    });
    queryClient.setQueryData(pluginSettingsQuery.queryKey, (list) => {
      if (list === undefined) return list;
      return {
        plugins: list.plugins.map((entry) => {
          if (entry.plugin !== plugin || saved.version < entry.saved.version)
            return entry;
          return {
            ...entry,
            saved,
            invalid: entry.invalid.filter((key) => !cleared.has(key)),
          };
        }),
      };
    });
  };

  // Drops the changes a save carried, unless a newer change replaced them meanwhile.
  const dropSent = (plugin: string, sent: readonly [string, Edit][]) => {
    const held = editsOf(plugin);
    for (const [key, edit] of sent)
      if (held.get(key) === edit) held.delete(key);
    publishEdits();
  };

  const saveToHub = async (plugin: string) => {
    const entry = entryOf(plugin);
    const sent = [...editsOf(plugin)].filter(([, edit]) => edit.complete);
    if (entry === undefined || sent.length === 0) return;
    const value: PluginSettingsValue = {
      ...entry.saved.value,
      ...Object.fromEntries(sent.map(([key, edit]) => [key, edit.value])),
    };
    setSave(plugin, { save: "saving" });
    try {
      const tenantId = await workspaceTenantId();
      const receipt = await productClient().saveSettings(tenantId, undefined, {
        command: "save_settings",
        idempotencyKey: crypto.randomUUID(),
        fields: {
          plugins: { [plugin]: { value, baseVersion: entry.saved.version } },
        },
      });
      const conflict = receipt.conflicts.find(
        (item) => item.field === "plugins" && item.plugin === plugin,
      );
      if (conflict?.field === "plugins") {
        await adopt(
          plugin,
          { value: conflict.currentValue, version: conflict.currentVersion },
          new Set(),
        );
        dropSent(plugin, sent);
        setSave(plugin, { save: "failed" });
        toast.error(wording.message.stepFailed);
        return;
      }
      const saved =
        (receipt.record.fields.plugins &&
          ownValue(receipt.record.fields.plugins, plugin)) ??
        entry.saved;
      // The hub checked each key whose value changed, so none of them holds a value that does not fit.
      const cleared = new Set(
        sent
          .filter(
            ([key, edit]) =>
              JSON.stringify(entry.saved.value?.[key]) !==
              JSON.stringify(edit.value),
          )
          .map(([key]) => key),
      );
      await adopt(plugin, saved, cleared);
      dropSent(plugin, sent);
      setSave(plugin, { save: "saved" });
    } catch (cause) {
      let rejected: typeof RejectedSetting.infer | null = null;
      if (cause instanceof ProductApiError) {
        const parsed = RejectedSetting(await refusalBody(cause));
        if (!(parsed instanceof type.errors)) rejected = parsed;
      }
      if (rejected !== null) {
        setSave(plugin, {
          save: "failed",
          refused: {
            key: rejected.key,
            refusal: refusal(rejected.problems),
          },
        });
        return;
      }
      setSave(plugin, { save: "failed" });
      dropSent(plugin, sent);
      toast.error(humanFault(cause, wording.message.stepFailed));
    }
  };

  const runQueuedSave = async (
    before: Promise<void>,
    plugin: string,
  ): Promise<void> => {
    await before;
    await saveToHub(plugin);
  };

  const enqueue = (plugin: string) => {
    const before = queues.current.get(plugin) ?? Promise.resolve();
    queues.current.set(plugin, runQueuedSave(before, plugin));
  };

  const change = (plugin: string, key: string, edit: Edit) => {
    editsOf(plugin).set(key, edit);
    publishEdits();
    if (edit.complete) enqueue(plugin);
  };

  const listOf = (plugin: string, key: string) => {
    const entry = entryOf(plugin);
    const field = entry?.fields.find((declared) => declared.key === key);
    if (entry === undefined || field?.control.kind !== "list") return null;
    return {
      control: field.control,
      rows: objects(current(editsRef.current, entry, key, field.default)),
    };
  };

  const changeList = (
    plugin: string,
    key: string,
    control: ListControl,
    rows: JsonObject[],
  ) => change(plugin, key, { value: rows, complete: filled(control, rows) });

  const group = (entry: Entry): PluginGroup => {
    const record = saves.get(entry.plugin);
    const held = edits.get(entry.plugin);
    const refusedOf = (key: string): Refusal => {
      if (record?.refused?.key === key) return record.refused.refusal;
      return NOTHING_REFUSED;
    };
    const problemOf = (key: string, invalid: string): string | null => {
      const refused = refusedOf(key);
      if (refused !== NOTHING_REFUSED) return refused.setting;
      if (entry.invalid.includes(key) && !held?.has(key)) return invalid;
      return null;
    };
    return {
      plugin: entry.plugin,
      label: entry.label,
      enabled: current(edits, entry, PLUGIN_ENABLED, entry.enabled) === true,
      enabledProblem: problemOf(PLUGIN_ENABLED, copy.invalid),
      save: record?.save ?? null,
      incomplete:
        held !== undefined && [...held.values()].some((edit) => !edit.complete),
      fields: entry.fields.map((declared): PluginField => {
        const value = current(edits, entry, declared.key, declared.default);
        const problems: CellProblems = {
          refused: refusedOf(declared.key).cells,
          waits: held?.get(declared.key)?.complete === false,
        };
        const declaredControl = declared.control;
        let control: PluginFieldControl;
        if (declaredControl.kind === "toggle") {
          control = { kind: "toggle", on: value === true };
        } else {
          control = {
            kind: "list",
            rows: objects(value).map((row, index) =>
              listRow(declaredControl, row, index, problems),
            ),
          };
        }
        let invalid: string = copy.invalid;
        if (declared.control.kind === "list") invalid = copy.invalidList;
        return {
          key: declared.key,
          label: declared.label,
          description: declared.description,
          control,
          problem: problemOf(declared.key, invalid),
        };
      }),
    };
  };

  let plugins: readonly PluginGroup[] | null = null;
  if (query.data !== undefined) plugins = query.data.plugins.map(group);
  let fault: string | null = null;
  if (query.error !== null) fault = humanFault(query.error, copy.readFailed);

  return {
    plugins,
    fault,
    onRetryRead: () => void query.refetch(),
    onToggle: (plugin, key, on) =>
      change(plugin, key, { value: on, complete: true }),
    onRowText: (plugin, key, row, property, text) => {
      const list = listOf(plugin, key);
      if (list === null) return;
      const trimmed = text.trim();
      const next = list.rows.map((item, index) => {
        if (rowId(list.control, item, index) !== row) return item;
        const edited: JsonObject = { ...item };
        if (trimmed === "") delete edited[property];
        else edited[property] = trimmed;
        return edited;
      });
      if (JSON.stringify(next) === JSON.stringify(list.rows)) return;
      changeList(plugin, key, list.control, next);
    },
    onAddRow: (plugin, key) => {
      const list = listOf(plugin, key);
      if (list === null) throw new Error(`${plugin} has no list ${key}`);
      const row: JsonObject = {};
      if (list.control.identity !== undefined)
        row[list.control.identity] = crypto.randomUUID();
      changeList(plugin, key, list.control, list.rows.concat(row));
      return rowId(list.control, row, list.rows.length);
    },
    onRemoveRow: (plugin, key, row) => {
      const list = listOf(plugin, key);
      if (list === null) return;
      changeList(
        plugin,
        key,
        list.control,
        list.rows.filter(
          (item, index) => rowId(list.control, item, index) !== row,
        ),
      );
    },
  };
}

// The value a setting has for the person now: their change, else what is saved, else the default.
function current(held: Edits, entry: Entry, key: string, fallback: Json): Json {
  const edit = held.get(entry.plugin)?.get(key);
  if (edit !== undefined) return edit.value;
  const saved = entry.saved.value;
  if (saved === null) return fallback;
  return ownValue(saved, key) ?? fallback;
}

function listRow(
  control: ListControl,
  row: JsonObject,
  index: number,
  problems: CellProblems,
): PluginListRow {
  const cells = [];
  // A row the person has started points at each required box still empty; a blank row does not yet.
  const started = Object.keys(control.properties).some(
    (property) => property !== control.identity && textOf(row[property]) !== "",
  );
  for (const [property, shown] of Object.entries(control.properties)) {
    if (property === control.identity) continue;
    const optional = shown.optional === true;
    const text = textOf(row[property]);
    let problem = problems.refused.get(`${String(index)}.${property}`) ?? null;
    if (problems.waits && started && !optional && text === "")
      problem = copy.required;
    cells.push({ property, label: shown.label, optional, text, problem });
  }
  return { id: rowId(control, row, index), cells };
}

/** Splits the hub's problems into the list boxes they name by row and property, and the rest. */
function refusal(problems: readonly PluginSettingIssue[]): Refusal {
  const cells = new Map<string, string>();
  let setting: string | null = null;
  for (const { path, kind } of problems) {
    if (CellPath.allows(path))
      cells.set(`${String(path[0])}.${path[1]}`, REASONS[kind]);
    else setting = REASONS[kind];
  }
  return { setting, cells };
}

// A row is known by its identity property; a list without one knows its rows by position.
function rowId(control: ListControl, row: JsonObject, index: number): string {
  const identity = control.identity;
  if (identity !== undefined) {
    const id = row[identity];
    if (typeof id === "string") return id;
  }
  return `#${String(index)}`;
}

/** Whether every row has text in each property it requires, so the list can be saved. */
function filled(control: ListControl, rows: JsonObject[]): boolean {
  return rows.every((row) =>
    Object.entries(control.properties).every(([property, shown]) => {
      if (shown.optional === true || property === control.identity) return true;
      const text = row[property];
      return typeof text === "string" && text !== "";
    }),
  );
}

function textOf(value: Json | undefined): string {
  if (typeof value === "string") return value;
  return "";
}

function objects(value: Json): JsonObject[] {
  if (!Array.isArray(value)) return [];
  return value.filter(JsonObject.allows);
}
