import { Switch } from "@corbits/react-ui";
import { DialogFieldLabel } from "@corbits/react-ui/ui/dialog";
import { PLUGIN_ENABLED } from "@corbits-builder/schemas/plugin-settings";
import { useRef, useState, type ReactNode } from "react";
import { wording } from "../../config.ts";
import {
  Banner,
  BannerAction,
  Button,
  dataFlag,
  QuietButton,
  QuietState,
  type Tone,
} from "../../components.tsx";
import { SettingsInput, SettingsRow } from "./settings-row.tsx";
import { SettingsGroup } from "./settings-section.tsx";
import styles from "./plugin-settings.module.css";

const copy = wording.settings.plugins;

const SAVE_TONES: Record<PluginSave, Tone> = {
  saving: "loading",
  saved: "success",
  failed: "error",
};

const SAVE_WORDS: Record<PluginSave, string> = {
  saving: wording.settings.preferences.saving,
  saved: wording.settings.preferences.saved,
  failed: wording.settings.preferences.failed,
};

/** How the last save of a plugin's settings went. */
export type PluginSave = "saving" | "saved" | "failed";

/** One text box of a list row: the property it holds, its text, and why it cannot be saved. */
type PluginListCell = {
  property: string;
  label: string;
  optional: boolean;
  text: string;
  problem: string | null;
};

export type PluginListRow = { id: string; cells: readonly PluginListCell[] };

export type PluginFieldControl =
  | { kind: "toggle"; on: boolean }
  | { kind: "list"; rows: readonly PluginListRow[] };

export type PluginField = {
  key: string;
  label: string;
  description: string;
  control: PluginFieldControl;
  /** Why the value shown cannot be saved as it is; null when it can. */
  problem: string | null;
};

export type PluginGroup = {
  plugin: string;
  label: string;
  enabled: boolean;
  /** Why the shown on/off value cannot be saved as it is; null when it can. */
  enabledProblem: string | null;
  save: PluginSave | null;
  /** A list has a row whose required text is missing, so the plugin's changes wait. */
  incomplete: boolean;
  fields: readonly PluginField[];
};

export type PluginSettingsViewProps = {
  /** Null until the settings have been read; an empty list is a workspace with none to set. */
  plugins: readonly PluginGroup[] | null;
  /** Why the settings could not be read. */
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
  /** Adds an empty row and returns its id. */
  onAddRow: (plugin: string, key: string) => string;
  onRemoveRow: (plugin: string, key: string, row: string) => void;
};

type Handlers = Omit<
  PluginSettingsViewProps,
  "plugins" | "fault" | "onRetryRead"
>;

/** A group per plugin with settings: its switch first, then a row per setting. */
export function PluginSettingsView({
  plugins,
  fault,
  onRetryRead,
  ...handlers
}: PluginSettingsViewProps) {
  if (plugins !== null)
    return plugins.map((group) => (
      <PluginGroupView key={group.plugin} group={group} {...handlers} />
    ));
  if (fault !== null)
    return (
      <Banner tone="error" title={fault}>
        <BannerAction>
          <Button variant="outline" onClick={onRetryRead}>
            {wording.action.retry}
          </Button>
        </BannerAction>
      </Banner>
    );
  return (
    <div role="status">
      <QuietState tone="loading">{copy.loading}</QuietState>
    </div>
  );
}

function groupLead(group: PluginGroup): ReactNode {
  if (group.incomplete) {
    return <QuietState tone="warning">{copy.incomplete}</QuietState>;
  }
  if (group.save !== null) {
    return (
      <QuietState tone={SAVE_TONES[group.save]}>
        {SAVE_WORDS[group.save]}
      </QuietState>
    );
  }
  return null;
}

function PluginGroupView({
  group,
  ...handlers
}: Handlers & { group: PluginGroup }) {
  const enabledId = `plugin-${group.plugin}-${PLUGIN_ENABLED}`;
  return (
    <SettingsGroup
      title={group.label}
      lead={<span role="status">{groupLead(group)}</span>}
    >
      <FieldRow
        id={enabledId}
        field={{
          label: copy.enabled,
          description: null,
          problem: group.enabledProblem,
        }}
        htmlFor={enabledId}
      >
        <SettingSwitch
          id={enabledId}
          name={copy.switchName(group.label, copy.enabled)}
          on={group.enabled}
          problem={group.enabledProblem}
          onChange={(on) => handlers.onToggle(group.plugin, PLUGIN_ENABLED, on)}
        />
      </FieldRow>
      {group.fields.map((field) => (
        <FieldView
          key={field.key}
          plugin={group.plugin}
          pluginLabel={group.label}
          field={field}
          {...handlers}
        />
      ))}
    </SettingsGroup>
  );
}

function FieldView({
  plugin,
  pluginLabel,
  field,
  ...handlers
}: Handlers & { plugin: string; pluginLabel: string; field: PluginField }) {
  const id = `plugin-${plugin}-${field.key}`;
  const control = field.control;
  if (control.kind === "toggle")
    return (
      <FieldRow id={id} field={field} htmlFor={id}>
        <SettingSwitch
          id={id}
          name={copy.switchName(pluginLabel, field.label)}
          on={control.on}
          problem={field.problem}
          onChange={(on) => handlers.onToggle(plugin, field.key, on)}
        />
      </FieldRow>
    );
  return (
    <ListControl
      id={id}
      plugin={plugin}
      field={field}
      rows={control.rows}
      {...handlers}
    />
  );
}

/**
 * A setting's row: its name, then what it does and any problem on the lines under it, beside its
 * control. htmlFor names the control the name labels, when one does.
 */
function FieldRow({
  id,
  field,
  htmlFor,
  children,
}: {
  id: string;
  field: {
    label: string;
    description: string | null;
    problem: string | null;
  };
  htmlFor?: string | undefined;
  children?: ReactNode;
}) {
  const hint: ReactNode[] = [field.description];
  if (field.problem !== null)
    hint.push(
      <span id={`${id}-problem`}>
        <QuietState tone="error" dot={false}>
          {field.problem}
        </QuietState>
      </span>,
    );
  return (
    <SettingsRow
      id={`${id}-row`}
      layout="columns"
      label={field.label}
      hint={hint}
      htmlFor={htmlFor}
    >
      {children}
    </SettingsRow>
  );
}

/** A switch named with its plugin, so several plugins' switches stay distinct. */
function SettingSwitch({
  id,
  name,
  on,
  problem,
  onChange,
}: {
  id: string;
  name: string;
  on: boolean;
  problem: string | null;
  onChange: (on: boolean) => void;
}) {
  const described = problemId(id, problem);
  return (
    <Switch
      id={id}
      label={name}
      checked={on}
      {...(described !== undefined ? { describedBy: described } : {})}
      onCheckedChange={onChange}
    />
  );
}

/**
 * A list's row with Add, then its rows across the group, a line of labeled boxes each with Remove.
 * The labels show once over the columns where the rows line up, and over every box where each row
 * stacks.
 */
function ListControl({
  id,
  plugin,
  field,
  rows,
  onRowText,
  onAddRow,
  onRemoveRow,
}: Handlers & {
  id: string;
  plugin: string;
  field: PluginField;
  rows: readonly PluginListRow[];
}) {
  // The row being edited; its first box takes focus, so the keyboard goes straight into it.
  const [editing, setEditing] = useState<string | null>(null);
  const add = useRef<HTMLButtonElement>(null);
  const opens = useRef(new Map<string, HTMLButtonElement>());
  const remove = (index: number, row: PluginListRow) => {
    const next = rows[index + 1];
    onRemoveRow(plugin, field.key, row.id);
    setEditing(null);
    // Focus stays in the list: on the next row's saved text, else on Add, since a form row has no handle.
    const open = next && opens.current.get(next.id);
    if (open) open.focus();
    else add.current?.focus();
  };
  const [first] = rows;
  return (
    <>
      <FieldRow id={id} field={field}>
        <Button
          ref={add}
          aria-label={copy.addTo(field.label)}
          onClick={() => setEditing(onAddRow(plugin, field.key))}
        >
          {copy.add}
        </Button>
      </FieldRow>
      <div className={styles.list} data-slot="plugin-list">
        {first !== undefined && (
          <div className={styles.columns} aria-hidden="true">
            {first.cells.map((cell) => (
              <span key={cell.property}>{label(cell)}</span>
            ))}
          </div>
        )}
        <ul
          className={styles.rows}
          aria-label={field.label}
          aria-describedby={problemId(id, field.problem)}
        >
          {rows.map((row, index) => {
            const name =
              row.cells.find((cell) => cell.text !== "")?.text ??
              copy.row(index + 1);
            const problem = row.cells.some((cell) => cell.problem !== null);
            if (!problem && editing !== row.id)
              return (
                <li key={row.id} className={styles.row}>
                  <button
                    ref={(button: HTMLButtonElement | null) => {
                      if (button === null) opens.current.delete(row.id);
                      else opens.current.set(row.id, button);
                    }}
                    type="button"
                    className={styles.saved}
                    onClick={() => setEditing(row.id)}
                  >
                    {row.cells.map((cell) => (
                      <span key={cell.property} className={styles.text}>
                        <span className={styles.textLabel}>{label(cell)}</span>
                        {cell.text}
                      </span>
                    ))}
                  </button>
                </li>
              );
            return (
              <li
                key={row.id}
                className={styles.row}
                data-editing=""
                data-problem={dataFlag(problem)}
                onBlur={(event) => {
                  if (event.currentTarget.contains(event.relatedTarget)) return;
                  setEditing(null);
                }}
              >
                <div className={styles.cells} role="group" aria-label={name}>
                  {row.cells.map((cell, column) => {
                    const box = `${id}-${row.id}-${cell.property}`;
                    return (
                      <div key={cell.property} className={styles.cell}>
                        <DialogFieldLabel htmlFor={box}>
                          {label(cell)}
                        </DialogFieldLabel>
                        <TextBox
                          id={box}
                          text={cell.text}
                          name={label(cell)}
                          required={!cell.optional}
                          invalid={cell.problem !== null}
                          describedBy={problemId(box, cell.problem)}
                          autoFocus={column === 0 && editing === row.id}
                          onCommit={(text) =>
                            onRowText(
                              plugin,
                              field.key,
                              row.id,
                              cell.property,
                              text,
                            )
                          }
                        />
                        {cell.problem !== null && (
                          <span
                            id={`${box}-problem`}
                            className={styles.problem}
                          >
                            <QuietState tone="error" dot={false}>
                              {cell.problem}
                            </QuietState>
                          </span>
                        )}
                      </div>
                    );
                  })}
                </div>
                <QuietButton
                  aria-label={copy.removeRow(name)}
                  onClick={() => remove(index, row)}
                >
                  {copy.remove}
                </QuietButton>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

const label = (cell: PluginListCell) =>
  cell.optional ? copy.optional(cell.label) : cell.label;

const problemId = (id: string, problem: string | null) =>
  problem === null ? undefined : `${id}-problem`;

/** Commits its text on blur or Enter, and takes a newer saved text when one arrives. */
function TextBox({
  id,
  text,
  name,
  required,
  invalid = false,
  describedBy,
  autoFocus = false,
  onCommit,
}: {
  id: string;
  text: string;
  /** Names a list box for screen readers, whose label shows only over the first row. */
  name?: string;
  required: boolean;
  invalid?: boolean;
  describedBy?: string | undefined;
  autoFocus?: boolean;
  onCommit: (text: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const value = draft ?? text;
  const commit = () => {
    onCommit(value);
    setDraft(null);
  };
  return (
    <SettingsInput
      id={id}
      value={value}
      aria-label={name}
      aria-required={required}
      aria-invalid={invalid}
      aria-describedby={describedBy}
      autoFocus={autoFocus}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") commit();
      }}
    />
  );
}
