import { queryOptions, useQuery } from "@tanstack/react-query";
import type { ModelChoice } from "@corbits-builder/schemas/models";
import { workspaceTenantId } from "../api/auth.ts";
import { productClient } from "../api/transport.ts";
import { keys } from "./keys.ts";

export type ModelChoiceField = {
  value: ModelChoice | null;
  version: number;
};

const EMPTY_MODEL_CHOICE_FIELD: ModelChoiceField = {
  value: null,
  version: 0,
};

// Versioned settings are not persisted to IndexedDB so stale versions are never restored.
const modelChoiceFieldQuery = queryOptions({
  queryKey: keys.modelChoiceField,
  meta: { persist: false },
  queryFn: async (): Promise<ModelChoiceField> => {
    const tenantId = await workspaceTenantId();
    const record = await productClient().personalSettings(tenantId);
    const field = record.fields.models;
    if (field === undefined) return EMPTY_MODEL_CHOICE_FIELD;
    return field;
  },
});

export function useModelChoiceField() {
  return useQuery(modelChoiceFieldQuery);
}
