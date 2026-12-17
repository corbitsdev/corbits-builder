import { Checkbox, Input } from "@corbits/react-ui";
import { InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import { CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { wording } from "../../../config.ts";
import { PasswordInput } from "@corbits-builder/plugin-ui/password-input";
import { ProviderPicker } from "./custom-provider-models.view.tsx";
import { EffortChips, PresetSelect } from "./model-preset-controls.view.tsx";
import type {
  CustomProviderFormViewProps,
  ModelFields,
} from "./custom-providers.types.ts";
import styles from "./custom-providers.module.css";
import { uiIconClass } from "../../../components/primitives.tsx";

const copy = wording.providers;
const tips = copy.custom.tips;
const TOKEN_LIMIT_ERROR_ID = "custom-token-limit-error";

function DialogField({
  label,
  tip,
  htmlFor,
  labelId,
  hint,
  children,
}: {
  label: string;
  tip: string;
  htmlFor?: string;
  labelId?: string;
  hint?: string | null;
  children?: ReactNode;
}) {
  return (
    <div className={styles.fieldGroup}>
      <span className={styles.fieldLabelRow}>
        {htmlFor ? (
          <label htmlFor={htmlFor} className={styles.fieldLabel}>
            {label}
          </label>
        ) : (
          <span id={labelId} className={styles.fieldLabel}>
            {label}
          </span>
        )}
        <InfoTooltip label={tip} triggerLabel={copy.custom.about(label)} />
      </span>
      {children}
      {hint ? <span className={styles.fieldHint}>{hint}</span> : null}
    </div>
  );
}

function EndpointKeyField({
  endpoint,
  onEndpointChange,
  keyAgain,
  disabled,
}: Pick<
  CustomProviderFormViewProps,
  "endpoint" | "onEndpointChange" | "keyAgain" | "disabled"
>) {
  return (
    <div className={styles.keyBlock}>
      {endpoint.keyless ? null : (
        <DialogField
          label={copy.key}
          tip={tips.key}
          htmlFor="provider-key"
          hint={keyAgain ? copy.custom.keyAgain : null}
        >
          <PasswordInput
            id="provider-key"
            autoComplete="off"
            spellCheck={false}
            value={endpoint.apiKey}
            disabled={disabled}
            onChange={(event) =>
              onEndpointChange({ ...endpoint, apiKey: event.target.value })
            }
          />
        </DialogField>
      )}
      <div className={styles.checkboxRow}>
        <Checkbox
          id="custom-keyless"
          label={copy.keyless}
          checked={endpoint.keyless}
          disabled={disabled}
          onCheckedChange={(checked) =>
            onEndpointChange({
              ...endpoint,
              keyless: checked,
              apiKey: "",
            })
          }
        />
        <InfoTooltip
          label={copy.keylessHint}
          triggerLabel={copy.custom.about(copy.keyless)}
        />
      </div>
    </div>
  );
}

function ConnectionSection({
  endpoint,
  onEndpointChange,
  apis,
  keyAgain,
  disabled,
}: Pick<
  CustomProviderFormViewProps,
  "endpoint" | "onEndpointChange" | "apis" | "keyAgain" | "disabled"
>) {
  return (
    <section className={styles.formSection}>
      <h3 className={styles.sectionSubhead}>{copy.custom.connection}</h3>
      <DialogField
        label={copy.custom.name}
        tip={tips.name}
        htmlFor="custom-name"
      >
        <Input
          id="custom-name"
          autoComplete="off"
          placeholder={copy.custom.namePlaceholder}
          value={endpoint.name}
          disabled={disabled}
          onChange={(event) =>
            onEndpointChange({ ...endpoint, name: event.target.value })
          }
        />
      </DialogField>
      <DialogField
        label={copy.custom.api}
        tip={tips.api}
        labelId="custom-api-label"
      >
        <ProviderPicker
          providers={apis.map((api) => ({
            id: api.id,
            label: api.label,
            hint: api.path.replaceAll("/", "/\u200b"),
            tip: api.tip,
          }))}
          chosenId={endpoint.api}
          disabled={disabled}
          labelledBy="custom-api-label"
          layout="apis"
          onChoose={(api) => onEndpointChange({ ...endpoint, api })}
        />
      </DialogField>
      <DialogField
        label={copy.baseUrl}
        tip={tips.baseUrl}
        htmlFor="provider-base-url"
      >
        <Input
          id="provider-base-url"
          type="url"
          autoComplete="off"
          spellCheck={false}
          placeholder={copy.custom.baseUrlPlaceholder}
          value={endpoint.baseUrl}
          disabled={disabled}
          onChange={(event) =>
            onEndpointChange({ ...endpoint, baseUrl: event.target.value })
          }
        />
      </DialogField>
      <EndpointKeyField
        endpoint={endpoint}
        onEndpointChange={onEndpointChange}
        keyAgain={keyAgain}
        disabled={disabled}
      />
    </section>
  );
}

function ModelIdentitySection({
  model,
  disabled,
  onChange,
}: {
  model: ModelFields;
  disabled: boolean;
  onChange: (model: ModelFields) => void;
}) {
  return (
    <section className={styles.formSection}>
      <h3 className={styles.sectionSubhead}>{copy.custom.model}</h3>
      <div className={styles.twoColGrid}>
        <DialogField
          label={copy.custom.modelId}
          tip={tips.modelId}
          htmlFor="custom-model-id"
        >
          <Input
            id="custom-model-id"
            autoComplete="off"
            spellCheck={false}
            placeholder={copy.custom.modelIdPlaceholder}
            value={model.id}
            disabled={disabled}
            onChange={(event) => onChange({ ...model, id: event.target.value })}
          />
        </DialogField>
        <DialogField
          label={copy.custom.displayName}
          tip={tips.modelName}
          htmlFor="custom-model-name"
        >
          <Input
            id="custom-model-name"
            autoComplete="off"
            spellCheck={false}
            placeholder={model.id.trim() || copy.custom.optional}
            value={model.label}
            disabled={disabled}
            onChange={(event) =>
              onChange({ ...model, label: event.target.value })
            }
          />
        </DialogField>
      </div>
    </section>
  );
}

function hasInvalidTokenLimits(model: ModelFields): boolean {
  const context = Number(model.contextWindow.trim());
  const output = Number(model.maxOutputTokens.trim());
  if (!Number.isInteger(context) || context <= 0) return false;
  if (!Number.isInteger(output) || output <= 0) return false;
  return output >= context;
}

function TokenLimitField({
  id,
  label,
  tip,
  value,
  invalid,
  disabled,
  onChange,
}: {
  id: string;
  label: string;
  tip: string;
  value: string;
  invalid?: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
}) {
  return (
    <DialogField label={label} tip={tip} htmlFor={id}>
      <Input
        id={id}
        type="number"
        inputMode="numeric"
        min={1}
        placeholder={copy.custom.optional}
        value={value}
        aria-invalid={invalid ? true : undefined}
        aria-describedby={invalid ? TOKEN_LIMIT_ERROR_ID : undefined}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
      />
    </DialogField>
  );
}

function ModelLimitsSection({
  model,
  presets,
  api,
  disabled,
  onChange,
}: {
  model: ModelFields;
  presets: CustomProviderFormViewProps["presets"];
  api: string;
  disabled: boolean;
  onChange: (model: ModelFields) => void;
}) {
  const modelName = model.id || copy.custom.modelId;
  const invalidLimits = hasInvalidTokenLimits(model);
  return (
    <section className={styles.formSection}>
      <h3 className={styles.sectionSubhead}>{copy.custom.limits}</h3>
      <PresetSelect
        id="custom-model-preset"
        model={model}
        modelName={modelName}
        presets={presets}
        api={api}
        disabled={disabled}
        layout="stacked"
        onChange={(next) => onChange(next)}
      />
      <div className={styles.twoColGrid}>
        <TokenLimitField
          id="custom-context-window"
          label={copy.custom.contextWindow}
          tip={tips.contextWindow}
          value={model.contextWindow}
          disabled={disabled}
          onChange={(contextWindow) =>
            onChange({ ...model, contextWindow, presetId: "" })
          }
        />
        <TokenLimitField
          id="custom-max-output"
          label={copy.custom.maxOutputTokens}
          tip={tips.maxOutputTokens}
          value={model.maxOutputTokens}
          invalid={invalidLimits}
          disabled={disabled}
          onChange={(maxOutputTokens) =>
            onChange({ ...model, maxOutputTokens, presetId: "" })
          }
        />
      </div>
      {invalidLimits ? (
        <p id={TOKEN_LIMIT_ERROR_ID} role="alert" className={styles.fieldError}>
          <CircleAlert aria-hidden="true" className={uiIconClass} />
          {copy.custom.limitsInvalid}
        </p>
      ) : null}
      <EffortChips
        model={model}
        modelName={modelName}
        disabled={disabled}
        layout="stacked"
        onChange={(next) => onChange(next)}
      />
    </section>
  );
}

export function CustomProviderFormView({
  endpoint,
  onEndpointChange,
  apis,
  presets,
  keyAgain,
  firstModel,
  onFirstModelChange,
  disabled,
}: CustomProviderFormViewProps) {
  return (
    <div className={styles.customForm}>
      <ConnectionSection
        endpoint={endpoint}
        onEndpointChange={onEndpointChange}
        apis={apis}
        keyAgain={keyAgain}
        disabled={disabled}
      />
      {firstModel === null ? null : (
        <>
          <ModelIdentitySection
            model={firstModel}
            disabled={disabled}
            onChange={onFirstModelChange}
          />
          <ModelLimitsSection
            model={firstModel}
            presets={presets}
            api={endpoint.api}
            disabled={disabled}
            onChange={onFirstModelChange}
          />
        </>
      )}
    </div>
  );
}
