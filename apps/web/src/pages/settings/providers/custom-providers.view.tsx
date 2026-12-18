import { ChevronDown } from "lucide-react";
import { useState } from "react";
import { wording } from "../../../config.ts";
import { QuietButton, uiIconClass } from "../../../components/primitives.tsx";
import {
  SettingsRow,
  SettingsRowActions,
  SettingsRowValue,
} from "../settings-row.tsx";
import {
  CustomProviderModelsView,
  ProviderDialog,
  ProviderPicker,
} from "./custom-provider-models.view.tsx";
import { CustomProviderFormView } from "./custom-provider-form.view.tsx";
import type {
  CustomProviderRowViewProps,
  EditCustomProviderDialogViewProps,
} from "./custom-providers.types.ts";
import styles from "./custom-providers.module.css";

export {
  CustomProviderFormView,
  CustomProviderModelsView,
  ProviderDialog,
  ProviderPicker,
};

const copy = wording.providers;

export function CustomProviderRowView({
  id,
  name,
  hint,
  modelCount,
  models,
  editable,
  removing,
  onEdit,
  onRemove,
  editor,
}: CustomProviderRowViewProps) {
  const [open, setOpen] = useState(false);
  const listId = `custom-models-${id}`;
  return (
    <>
      <SettingsRow label={name} hint={hint}>
        <SettingsRowValue>
          <QuietButton
            aria-expanded={open}
            aria-controls={listId}
            onClick={() => setOpen(!open)}
          >
            {copy.custom.modelCount(modelCount)}
            <ChevronDown aria-hidden="true" className={uiIconClass} />
          </QuietButton>
          <SettingsRowActions
            label={copy.custom.options(name)}
            editLabel={copy.custom.edit}
            dangerLabel={copy.custom.remove}
            confirmLabel={copy.custom.confirmRemove}
            editable={editable}
            busy={removing}
            onEdit={onEdit}
            onConfirm={onRemove}
          />
          {editor}
        </SettingsRowValue>
      </SettingsRow>
      {open ? (
        <div id={listId} className={styles.customModels}>
          {models}
        </div>
      ) : null}
    </>
  );
}

export function EditCustomProviderDialogView({
  name,
  form,
  tests,
  ready,
  busy,
  onSubmit,
  onClose,
}: EditCustomProviderDialogViewProps) {
  return (
    <ProviderDialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      title={copy.custom.editTitle(name)}
      description={copy.custom.editLead}
      busy={busy}
      ready={ready}
      tests={tests}
      onSubmit={onSubmit}
      wide
      focusDialog
    >
      <CustomProviderFormView {...form} disabled={busy} />
    </ProviderDialog>
  );
}
