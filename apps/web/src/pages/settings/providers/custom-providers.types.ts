import type { ReactNode } from "react";
import type { Effort, ModelPreset } from "@corbits-builder/schemas/models";

/** A model as typed; its token counts stay text until the list is saved. */
export type ModelFields = {
  id: string;
  label: string;
  contextWindow: string;
  maxOutputTokens: string;
  efforts: readonly Effort[];
  presetId?: string;
};

export type SaveState = "saving" | "saved" | "failed";

export type CustomProviderModelsViewProps = {
  models: readonly (ModelFields & { fixed: boolean })[];
  presets: readonly ModelPreset[];
  api?: string;
  duplicateIds: boolean;
  saveState: SaveState | null;
  onModelChange: (
    index: number,
    model: ModelFields,
    immediate?: boolean,
  ) => void;
  onModelCommit: () => void;
  onRemoveModel: (index: number) => void;
  onAddModel: () => void;
};

/** An endpoint's connection as typed. */
export type EndpointFields = {
  name: string;
  api: string;
  baseUrl: string;
  apiKey: string;
  keyless: boolean;
};

export type CustomProviderFormViewProps = {
  endpoint: EndpointFields;
  onEndpointChange: (endpoint: EndpointFields) => void;
  apis: readonly { id: string; label: string; path: string; tip: string }[];
  presets: readonly ModelPreset[];
  keyAgain: boolean;
  firstModel: ModelFields | null;
  onFirstModelChange: (model: ModelFields) => void;
  disabled: boolean;
};

export type CustomProviderFields = Omit<
  CustomProviderFormViewProps,
  "disabled"
>;

export type EditCustomProviderDialogViewProps = {
  name: string;
  form: CustomProviderFields;
  tests: boolean;
  ready: boolean;
  busy: boolean;
  onSubmit: () => void;
  onClose: () => void;
};

export type CustomProviderRowViewProps = {
  id: string;
  name: string;
  hint: string;
  modelCount: number;
  models: ReactNode;
  editable: boolean;
  removing: boolean;
  onEdit: () => void;
  onRemove: () => void;
  editor: ReactNode;
};
