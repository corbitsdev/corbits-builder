import { clsx } from "clsx";
import type { ModelPreset } from "@corbits-builder/schemas/models";
import { wording } from "../../../config.ts";
import { Button as UiButton } from "@corbits/react-ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import { X } from "lucide-react";
import type { ReactNode } from "react";
import { Button, QuietState } from "../../../components/primitives.tsx";
import { ProviderFormBody } from "./provider-form.tsx";
import { ProviderPicker } from "./provider-picker.view.tsx";
import {
  SettingsInput,
  SettingsRow,
  SettingsRowValue,
} from "../settings-row.tsx";
import { ModelPresetControls } from "./model-preset-controls.view.tsx";
import type {
  CustomProviderModelsViewProps,
  ModelFields,
  SaveState,
} from "./custom-providers.types.ts";
import band from "../../../components/dialog-band.module.css";
import styles from "./custom-providers.module.css";

export { ProviderPicker };

const copy = wording.providers;
const tips = copy.custom.tips;

const MODEL_FIELDS = [
  { key: "label", label: copy.custom.modelName, tip: tips.modelName },
  {
    key: "contextWindow",
    label: copy.custom.contextWindow,
    tip: tips.contextWindow,
  },
  {
    key: "maxOutputTokens",
    label: copy.custom.maxOutputTokens,
    tip: tips.maxOutputTokens,
  },
] as const satisfies readonly {
  key: "label" | "contextWindow" | "maxOutputTokens";
  label: string;
  tip: string;
}[];

const SUBMIT_LABELS = {
  test: { idle: copy.test, busy: copy.testing },
  save: { idle: copy.custom.save, busy: copy.custom.saving },
} as const;

const SAVE_STATES = {
  saving: { tone: "loading", label: copy.custom.saving },
  saved: { tone: "success", label: copy.custom.savedState },
  failed: { tone: "error", label: copy.custom.failedState },
} as const satisfies Record<SaveState, { tone: string; label: string }>;

/** Title, lead, the fields, and Cancel or Back beside the dialog's action. */
export function ProviderDialog(props: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description?: string | undefined;
  busy: boolean;
  canCancelWhileBusy?: boolean | undefined;
  ready: boolean;
  tests: boolean;
  submitLabel?: { idle: string; busy: string } | undefined;
  onSubmit: () => void;
  onBack?: (() => void) | undefined;
  rows?: boolean;
  wide?: boolean;
  focusDialog?: boolean;
  children: ReactNode;
}) {
  const { busy, onBack, onOpenChange } = props;
  return (
    <Dialog open={props.open} onOpenChange={onOpenChange}>
      <DialogContent
        className={clsx(band.content, props.wide && styles.dialogWide)}
        {...(props.description === undefined
          ? { "aria-describedby": undefined }
          : {})}
        {...(props.focusDialog
          ? {
              onOpenAutoFocus: (event: Event) => {
                event.preventDefault();
                (event.currentTarget as HTMLElement).focus();
              },
            }
          : {})}
      >
        <DialogHeader>
          <DialogTitle>{props.title}</DialogTitle>
          {props.description === undefined ? null : (
            <DialogDescription>{props.description}</DialogDescription>
          )}
        </DialogHeader>
        <form
          className={band.scroll}
          onSubmit={(event) => {
            event.preventDefault();
            props.onSubmit();
          }}
        >
          <ProviderFormBody rows={props.rows ?? false}>
            {props.children}
          </ProviderFormBody>
          <DialogFooter className={band.footer}>
            <Button
              variant="ghost"
              disabled={busy && !props.canCancelWhileBusy}
              onClick={onBack ?? (() => onOpenChange(false))}
            >
              {onBack ? copy.custom.back : wording.action.cancel}
            </Button>
            <Button
              variant="primary"
              type="submit"
              loading={busy}
              disabled={!props.ready}
            >
              {
                (props.submitLabel ??
                  SUBMIT_LABELS[props.tests ? "test" : "save"])[
                  busy ? "busy" : "idle"
                ]
              }
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** The column heads of a model list, each with its tooltip, and a save state when there is one. */
export function ModelHeader({
  duplicate,
  removable = false,
  children,
}: {
  duplicate: boolean;
  removable?: boolean;
  children?: ReactNode;
}) {
  return (
    <SettingsRow
      label={
        <>
          {copy.custom.modelId}
          <InfoTooltip
            label={tips.modelId}
            triggerLabel={copy.custom.about(copy.custom.modelId)}
          />
        </>
      }
      hint={
        duplicate ? (
          <span role="alert">{copy.custom.duplicateIds}</span>
        ) : (
          (children ?? copy.custom.optionalDefault)
        )
      }
    >
      <SettingsRowValue>
        {MODEL_FIELDS.map((field) => (
          <span key={field.key} className={styles.tokenHead}>
            {field.label}
            <InfoTooltip
              label={field.tip}
              triggerLabel={copy.custom.about(field.label)}
            />
          </span>
        ))}
        {removable ? (
          <span className={styles.tokenRemove} aria-hidden="true" />
        ) : null}
      </SettingsRowValue>
    </SettingsRow>
  );
}

type ModelRowProps = {
  model: ModelFields;
  presets: readonly ModelPreset[];
  api?: string | undefined;
  editableId: boolean;
  disabled: boolean;
  onChange: (model: ModelFields, immediate?: boolean) => void;
  onCommit?: () => void;
  children?: ReactNode;
};

/** One model as a row of quiet fields; its id is a field until it is saved. */
export function ModelRow({
  model,
  presets,
  api,
  editableId,
  disabled,
  onChange,
  onCommit,
  children,
}: ModelRowProps) {
  const blur = onCommit ? { onBlur: onCommit } : {};
  const idLabel = editableId ? (
    <SettingsInput
      size="token"
      aria-label={copy.custom.modelId}
      placeholder={copy.custom.modelId}
      autoComplete="off"
      spellCheck={false}
      value={model.id}
      disabled={disabled}
      onChange={(event) => onChange({ ...model, id: event.target.value })}
      {...blur}
    />
  ) : (
    model.id
  );
  return (
    <div className={styles.modelBlock}>
      <SettingsRow label={idLabel}>
        <SettingsRowValue>
          {MODEL_FIELDS.map((field) => (
            <SettingsInput
              key={field.key}
              size="token"
              aria-label={copy.custom.modelField(
                model.id || copy.custom.modelId,
                field.label,
              )}
              autoComplete="off"
              spellCheck={false}
              {...(field.key === "label"
                ? { placeholder: model.id.trim() || copy.custom.optional }
                : {
                    type: "number",
                    inputMode: "numeric" as const,
                    min: 1,
                    placeholder: copy.custom.optional,
                    title: copy.custom.optionalDefault,
                  })}
              value={model[field.key]}
              disabled={disabled}
              onChange={(event) =>
                onChange({
                  ...model,
                  [field.key]: event.target.value,
                  ...(field.key === "label" ? {} : { presetId: "" }),
                })
              }
              {...blur}
            />
          ))}
          {children}
        </SettingsRowValue>
      </SettingsRow>
      <ModelPresetControls
        model={model}
        presets={presets}
        api={api}
        disabled={disabled}
        onChange={onChange}
      />
    </div>
  );
}

/** An endpoint's models, each edited in place. */
export function CustomProviderModelsView({
  models,
  presets,
  api,
  duplicateIds,
  saveState,
  onModelChange,
  onModelCommit,
  onRemoveModel,
  onAddModel,
}: CustomProviderModelsViewProps) {
  return (
    <>
      <ModelHeader duplicate={duplicateIds} removable>
        {saveState ? (
          <QuietState tone={SAVE_STATES[saveState].tone}>
            {SAVE_STATES[saveState].label}
          </QuietState>
        ) : null}
      </ModelHeader>
      {models.map((model, index) => (
        <ModelRow
          key={index}
          model={model}
          presets={presets}
          api={api}
          editableId={!model.fixed}
          disabled={false}
          onChange={(next, immediate) => onModelChange(index, next, immediate)}
          onCommit={onModelCommit}
        >
          <UiButton
            variant="ghost"
            size="icon"
            aria-label={copy.custom.removeModel(model.id)}
            disabled={models.length === 1}
            onClick={() => onRemoveModel(index)}
          >
            <X aria-hidden="true" />
          </UiButton>
        </ModelRow>
      ))}
      <SettingsRow>
        <Button variant="ghost" onClick={onAddModel}>
          {copy.custom.addModel}
        </Button>
      </SettingsRow>
    </>
  );
}
