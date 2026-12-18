import type { Effort, ModelPreset } from "@corbits-builder/schemas/models";
import { Select } from "@corbits/react-ui";
import { InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import { wording } from "../../../config.ts";
import { QuietSelect } from "../../../components/primitives.tsx";
import type { ModelFields } from "./custom-providers.types.ts";
import styles from "./custom-providers.module.css";

const copy = wording.providers;
const tips = copy.custom.tips;
const CUSTOM_PRESET_VALUE = "__custom__";

export const EFFORT_LEVELS: readonly Effort[] = [
  "low",
  "medium",
  "high",
  "max",
];

function formatContextTokens(tokens: number): string {
  if (tokens >= 1_000_000) return `${Math.round(tokens / 1_000_000)}M`;
  if (tokens >= 1_000) return `${Math.floor(tokens / 1_000)}K`;
  return String(tokens);
}

function orderPresets(
  presets: readonly ModelPreset[],
  api?: string,
): readonly ModelPreset[] {
  if (!api) return presets;
  const matching: ModelPreset[] = [];
  const other: ModelPreset[] = [];
  for (const preset of presets) {
    if (preset.api === api) matching.push(preset);
    else other.push(preset);
  }
  return [...matching, ...other];
}

function groupPresets(
  presets: readonly ModelPreset[],
): readonly { family: string; items: ModelPreset[] }[] {
  const groups = new Map<string, ModelPreset[]>();
  for (const preset of presets) {
    const existing = groups.get(preset.family);
    if (existing) existing.push(preset);
    else groups.set(preset.family, [preset]);
  }
  return [...groups.entries()].map(([family, items]) => ({ family, items }));
}

function sameEfforts(
  left: readonly Effort[],
  right: readonly Effort[] | undefined,
): boolean {
  const other = right ?? [];
  if (left.length !== other.length) return false;
  return left.every((entry) => other.includes(entry));
}

function presetMatchesModel(preset: ModelPreset, model: ModelFields): boolean {
  const maxOutputTokens =
    preset.maxOutputTokens !== undefined ? String(preset.maxOutputTokens) : "";
  return (
    model.contextWindow.trim() === String(preset.contextWindow) &&
    model.maxOutputTokens.trim() === maxOutputTokens &&
    sameEfforts(model.efforts, preset.efforts)
  );
}

function hasCustomLimits(model: ModelFields): boolean {
  return (
    model.contextWindow.trim().length > 0 ||
    model.maxOutputTokens.trim().length > 0 ||
    model.efforts.length > 0
  );
}

function resolvePresetValue(
  model: ModelFields,
  presets: readonly ModelPreset[],
): string {
  if (model.presetId === CUSTOM_PRESET_VALUE) return CUSTOM_PRESET_VALUE;
  if (model.presetId) {
    const selected = presets.find((entry) => entry.id === model.presetId);
    if (selected && presetMatchesModel(selected, model)) return selected.id;
  }
  if (!hasCustomLimits(model)) return "";
  const matched = presets.find((entry) => presetMatchesModel(entry, model));
  return matched ? matched.id : CUSTOM_PRESET_VALUE;
}

function applyPreset(
  model: ModelFields,
  preset: ModelPreset | undefined,
): ModelFields {
  if (!preset) {
    return {
      ...model,
      presetId: "",
      contextWindow: "",
      maxOutputTokens: "",
      efforts: [],
    };
  }
  return {
    ...model,
    presetId: preset.id,
    contextWindow: String(preset.contextWindow),
    maxOutputTokens:
      preset.maxOutputTokens !== undefined
        ? String(preset.maxOutputTokens)
        : "",
    efforts: preset.efforts ? [...preset.efforts] : [],
  };
}

function toggleEffort(efforts: readonly Effort[], target: Effort): Effort[] {
  if (efforts.includes(target)) {
    return efforts.filter((entry) => entry !== target);
  }
  return EFFORT_LEVELS.filter(
    (entry) => entry === target || efforts.includes(entry),
  );
}

function PresetOptions({
  grouped,
}: {
  grouped: readonly { family: string; items: ModelPreset[] }[];
}) {
  return (
    <>
      <option value="">{copy.custom.presetDefault}</option>
      <option value={CUSTOM_PRESET_VALUE}>{copy.custom.presetCustom}</option>
      {grouped.map((group) => (
        <optgroup key={group.family} label={group.family}>
          {group.items.map((preset) => (
            <option key={preset.id} value={preset.id}>
              {`${preset.label} (${formatContextTokens(preset.contextWindow)})`}
            </option>
          ))}
        </optgroup>
      ))}
    </>
  );
}

export function PresetSelect({
  model,
  modelName,
  presets,
  api,
  disabled,
  layout = "inline",
  id,
  onChange,
}: {
  model: ModelFields;
  modelName: string;
  presets: readonly ModelPreset[];
  api?: string | undefined;
  disabled: boolean;
  layout?: "inline" | "stacked";
  id?: string;
  onChange: (model: ModelFields, immediate?: boolean) => void;
}) {
  const ordered = orderPresets(presets, api);
  const grouped = groupPresets(ordered);
  if (grouped.length === 0) return null;

  const value = resolvePresetValue(model, ordered);
  const handleChange = (nextValue: string) => {
    if (nextValue === CUSTOM_PRESET_VALUE) {
      onChange({ ...model, presetId: CUSTOM_PRESET_VALUE });
      return;
    }
    const chosen = ordered.find((entry) => entry.id === nextValue);
    onChange(applyPreset(model, chosen), true);
  };

  if (layout === "stacked") {
    return (
      <div className={styles.fieldGroup}>
        <span className={styles.fieldLabelRow}>
          <label htmlFor={id} className={styles.fieldLabel}>
            {copy.custom.modelPreset}
          </label>
          <InfoTooltip
            label={tips.modelPreset}
            triggerLabel={copy.custom.about(copy.custom.modelPreset)}
          />
        </span>
        <Select
          id={id}
          aria-label={copy.custom.modelField(
            modelName,
            copy.custom.modelPreset,
          )}
          className={styles.fullSelect}
          value={value}
          disabled={disabled}
          onChange={(event) => handleChange(event.target.value)}
        >
          <PresetOptions grouped={grouped} />
        </Select>
      </div>
    );
  }

  return (
    <div className={styles.extrasGroup}>
      <span className={styles.extrasLabel}>
        {copy.custom.modelPreset}
        <InfoTooltip
          label={tips.modelPreset}
          triggerLabel={copy.custom.about(copy.custom.modelPreset)}
        />
      </span>
      <QuietSelect
        aria-label={copy.custom.modelField(modelName, copy.custom.modelPreset)}
        value={value}
        disabled={disabled}
        onChange={(event) => handleChange(event.target.value)}
      >
        <PresetOptions grouped={grouped} />
      </QuietSelect>
    </div>
  );
}

export function EffortChips({
  model,
  modelName,
  disabled,
  layout = "inline",
  onChange,
}: {
  model: ModelFields;
  modelName: string;
  disabled: boolean;
  layout?: "inline" | "stacked";
  onChange: (model: ModelFields, immediate?: boolean) => void;
}) {
  const chips = (
    <div
      className={styles.effortChips}
      role="group"
      aria-label={copy.custom.modelField(
        modelName,
        copy.custom.reasoningEffort,
      )}
    >
      {EFFORT_LEVELS.map((effort) => (
        <button
          key={effort}
          type="button"
          aria-pressed={model.efforts.includes(effort)}
          disabled={disabled}
          className={styles.effortChip}
          onClick={() =>
            onChange(
              {
                ...model,
                presetId: "",
                efforts: toggleEffort(model.efforts, effort),
              },
              true,
            )
          }
        >
          {copy.custom.effortLabels[effort]}
        </button>
      ))}
    </div>
  );

  if (layout === "stacked") {
    return (
      <div className={styles.fieldGroup}>
        <span className={styles.fieldLabelRow}>
          <span className={styles.fieldLabel}>
            {copy.custom.reasoningEffort}
          </span>
          <InfoTooltip
            label={tips.reasoningEffort}
            triggerLabel={copy.custom.about(copy.custom.reasoningEffort)}
          />
        </span>
        {chips}
      </div>
    );
  }

  return (
    <div className={styles.extrasGroup}>
      <span className={styles.extrasLabel}>
        {copy.custom.reasoningEffort}
        <InfoTooltip
          label={tips.reasoningEffort}
          triggerLabel={copy.custom.about(copy.custom.reasoningEffort)}
        />
      </span>
      {chips}
    </div>
  );
}

export function ModelPresetControls({
  model,
  presets,
  api,
  disabled,
  onChange,
}: {
  model: ModelFields;
  presets: readonly ModelPreset[];
  api?: string | undefined;
  disabled: boolean;
  onChange: (model: ModelFields, immediate?: boolean) => void;
}) {
  const modelName = model.id || copy.custom.modelId;
  return (
    <div className={styles.modelExtras}>
      <PresetSelect
        model={model}
        modelName={modelName}
        presets={presets}
        api={api}
        disabled={disabled}
        onChange={onChange}
      />
      <EffortChips
        model={model}
        modelName={modelName}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}
