import { EmptyState, Switch } from "@corbits/react-ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFieldLabel,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import { PLUGIN_ENABLED } from "@corbits-builder/schemas/plugin-settings";
import { useState, type ReactNode } from "react";
import { wording } from "../../../config.ts";
import {
  Banner,
  BannerAction,
  Button,
  Field,
  FieldLine,
  QuietState,
  type Tone,
} from "../../../components/primitives.tsx";
import {
  ListControl,
  problemId,
  type PluginListRow,
} from "./plugin-settings-list.tsx";
import type {
  PluginField,
  PluginGroup,
  PluginSave,
  PluginSettingsViewProps,
} from "./plugin-settings.types.ts";
import { SettingsPage } from "../settings-section.tsx";
import styles from "./plugin-settings.module.css";

export type { PluginListRow };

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

type Handlers = Omit<
  PluginSettingsViewProps,
  "plugins" | "fault" | "onRetryRead"
>;

function PluginSettingsEmpty() {
  return (
    <EmptyState
      title="No plugins installed"
      description="Installed plugins will appear here."
    />
  );
}

/** Installed plugins as a scannable table with a click-to-open configuration dialog. */
export function PluginSettingsView(props: PluginSettingsViewProps) {
  return (
    <SettingsPage title={wording.settings.tab.plugins}>
      <PluginSettingsBody {...props} />
    </SettingsPage>
  );
}

function PluginSettingsBody({
  plugins,
  fault,
  onRetryRead,
  ...handlers
}: PluginSettingsViewProps) {
  const [activePlugin, setActivePlugin] = useState<string | null>(null);
  if (plugins !== null) {
    if (plugins.length === 0) return <PluginSettingsEmpty />;
    const activeGroup =
      activePlugin === null
        ? null
        : (plugins.find((group) => group.plugin === activePlugin) ?? null);
    return (
      <>
        <PluginTable
          plugins={plugins}
          onConfigure={setActivePlugin}
          {...handlers}
        />
        <PluginConfigDialog
          group={activeGroup}
          onClose={() => setActivePlugin(null)}
          {...handlers}
        />
      </>
    );
  }
  if (fault !== null) {
    return (
      <Banner tone="error" title={fault}>
        <BannerAction>
          <Button variant="outline" onClick={onRetryRead}>
            {wording.action.retry}
          </Button>
        </BannerAction>
      </Banner>
    );
  }
  return (
    <div role="status">
      <QuietState tone="loading">{copy.loading}</QuietState>
    </div>
  );
}

function groupLead(group: PluginGroup): ReactNode {
  if (group.incomplete)
    return <QuietState tone="warning">{copy.incomplete}</QuietState>;
  if (group.save !== null) {
    return (
      <QuietState tone={SAVE_TONES[group.save]}>
        {SAVE_WORDS[group.save]}
      </QuietState>
    );
  }
  return null;
}

function pluginDescription(group: PluginGroup): string {
  if (group.description !== undefined && group.description !== "")
    return group.description;
  if (group.fields.length === 0) return "No additional settings";
  if (group.fields.length === 1) {
    const [only] = group.fields;
    if (only !== undefined)
      return only.description !== "" ? only.description : only.label;
  }
  return group.fields.map((field) => field.label).join(" · ");
}

const CONFIG_HEAD = "Configuration";

function configSummary(group: PluginGroup): ReactNode {
  if (group.fields.length === 0) {
    // Held under the middle of the column's heading: the dash shares one cell with an unseen copy
    // of the heading, so the two are the same width and end on the same edge.
    return (
      <span className={styles.none}>
        <span aria-hidden="true">{CONFIG_HEAD}</span>
        <span>—</span>
      </span>
    );
  }
  const problemCount = group.fields.filter(
    (field) => field.problem !== null,
  ).length;
  if (problemCount > 0) {
    return (
      <QuietState tone="error">
        {problemCount === 1 ? "1 issue" : `${String(problemCount)} issues`}
      </QuietState>
    );
  }
  if (group.fields.length === 1) {
    const [only] = group.fields;
    if (only?.control.kind === "toggle") return only.control.on ? "On" : "Off";
    if (only?.control.kind === "list") {
      const count = only.control.rows.length;
      return count === 1 ? "1 item" : `${String(count)} items`;
    }
  }
  return `${String(group.fields.length)} settings`;
}

function PluginTable({
  plugins,
  onConfigure,
  ...handlers
}: Handlers & {
  plugins: readonly PluginGroup[];
  onConfigure: (plugin: string) => void;
}) {
  return (
    <div className={styles.tableWrap}>
      <table className={styles.table} aria-label={wording.settings.tab.plugins}>
        <thead>
          <tr>
            <th scope="col">Plugin</th>
            <th scope="col">Status</th>
            <th scope="col" className={styles.configHead}>
              {CONFIG_HEAD}
            </th>
          </tr>
        </thead>
        <tbody>
          {plugins.map((group) => (
            <PluginRow
              key={group.plugin}
              group={group}
              onConfigure={() => onConfigure(group.plugin)}
              {...handlers}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PluginRow({
  group,
  onConfigure,
  onToggle,
}: Handlers & { group: PluginGroup; onConfigure: () => void }) {
  const enabledId = `plugin-${group.plugin}-${PLUGIN_ENABLED}`;
  const configurable = group.fields.length > 0;
  const status = groupLead(group);
  return (
    <tr className={styles.tableRow}>
      <td className={styles.pluginCell}>
        <div className={styles.pluginHead}>
          {configurable ? (
            <button
              type="button"
              className={styles.pluginNameButton}
              onClick={onConfigure}
            >
              {group.label}
            </button>
          ) : (
            <span className={styles.pluginName}>{group.label}</span>
          )}
          {status !== null && (
            <span role="status" className={styles.rowStatus}>
              {status}
            </span>
          )}
        </div>
        <p className={styles.pluginDesc}>{pluginDescription(group)}</p>
        {group.enabledProblem !== null && (
          <span id={`${enabledId}-problem`} className={styles.rowProblem}>
            <QuietState tone="error" dot={false}>
              {group.enabledProblem}
            </QuietState>
          </span>
        )}
      </td>
      <td>
        <div className={styles.statusCell}>
          <SettingSwitch
            id={enabledId}
            name={copy.switchName(group.label, copy.enabled)}
            on={group.enabled}
            problem={group.enabledProblem}
            onChange={(on) => onToggle(group.plugin, PLUGIN_ENABLED, on)}
          />
        </div>
      </td>
      <td>
        <div className={styles.configCell}>
          <span className={styles.configSummary}>{configSummary(group)}</span>
          {configurable && (
            <Button
              variant="outline"
              size="sm"
              aria-label={`Configure ${group.label}`}
              onClick={onConfigure}
            >
              Configure
            </Button>
          )}
        </div>
      </td>
    </tr>
  );
}

function PluginConfigDialog({
  group,
  onClose,
  ...handlers
}: Handlers & { group: PluginGroup | null; onClose: () => void }) {
  if (group === null) return null;
  const enabledId = `plugin-dialog-${group.plugin}-${PLUGIN_ENABLED}`;
  return (
    <Dialog open onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className={styles.dialogContent}>
        <DialogHeader>
          <DialogTitle>{group.label}</DialogTitle>
          <DialogDescription>
            Configure settings for this plugin. Changes save automatically.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className={styles.dialogBody}>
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
              onChange={(on) =>
                handlers.onToggle(group.plugin, PLUGIN_ENABLED, on)
              }
            />
          </FieldRow>
          {group.fields.length > 0 && (
            <div className={styles.dialogFields}>
              {group.fields.map((field) => (
                <FieldView
                  key={field.key}
                  plugin={group.plugin}
                  pluginLabel={group.label}
                  field={field}
                  {...handlers}
                />
              ))}
            </div>
          )}
        </DialogBody>
        <DialogFooter>
          <span role="status" className={styles.dialogStatus}>
            {groupLead(group)}
          </span>
          <Button variant="primary" onClick={onClose}>
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
  if (control.kind === "toggle") {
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
  }
  return (
    <div className={styles.listField}>
      <ListControl
        id={id}
        plugin={plugin}
        fieldKey={field.key}
        fieldLabel={field.label}
        fieldProblem={field.problem}
        rows={control.rows}
        headerRow={(addButton) => (
          <FieldRow id={id} field={field}>
            {addButton}
          </FieldRow>
        )}
        onRowText={handlers.onRowText}
        onAddRow={handlers.onAddRow}
        onRemoveRow={handlers.onRemoveRow}
      />
    </div>
  );
}

function FieldRow({
  id,
  field,
  htmlFor,
  children,
}: {
  id: string;
  field: { label: string; description: string | null; problem: string | null };
  htmlFor?: string | undefined;
  children?: ReactNode;
}) {
  const label =
    field.description !== null && field.description !== "" ? (
      <span className={styles.fieldLabel}>
        {field.label}
        <InfoTooltip
          label={field.description}
          triggerLabel={`About ${field.label}`}
        />
      </span>
    ) : (
      field.label
    );
  const hint =
    field.problem === null ? null : (
      <span id={`${id}-problem`}>
        <QuietState tone="error" dot={false}>
          {field.problem}
        </QuietState>
      </span>
    );
  return (
    <Field>
      <FieldLine>
        <DialogFieldLabel htmlFor={htmlFor}>{label}</DialogFieldLabel>
        {children}
      </FieldLine>
      {hint}
    </Field>
  );
}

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
