import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import type {
  ModelCatalog,
  ModelProvider,
} from "@corbits-builder/schemas/models";
import { wording } from "../../config.ts";
import { keys } from "../../queries/keys.ts";
import { productClient } from "../../api/transport.ts";
import { workspaceTenantId } from "../../api/auth.ts";
import { setCredential } from "../../api/credentials.ts";
import type {
  AddProviderDialogViewProps,
  AddProviderStep,
} from "./add-provider-dialog.view.tsx";
import { useCustomProviderDraft } from "./custom-providers.model.ts";
import {
  apiKeyAndCustomTiles,
  CUSTOM_ENDPOINT_TILE_ID,
  message,
  providersByKind,
  useModelCatalog,
} from "../model-catalog.ts";

const copy = wording.providers;
const NO_CUSTOM_APIS: ModelCatalog["customApis"] = [];

export type AddProviderDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConnected: () => void;
  providerId?: string | undefined;
};

export function useAddProviderDialog({
  open,
  onOpenChange,
  onConnected,
  providerId,
}: AddProviderDialogProps): AddProviderDialogViewProps {
  const catalog = useModelCatalog();
  const queryClient = useQueryClient();
  const providers = providersByKind(catalog.data?.providers, "api_key");
  const apis = catalog.data?.customApis ?? NO_CUSTOM_APIS;
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [secret, setSecret] = useState("");
  const customDraft = useCustomProviderDraft(apis);
  const [busy, setBusy] = useState(false);
  const custom = (providerId ?? chosenId) === CUSTOM_ENDPOINT_TILE_ID;
  const chosen: ModelProvider | undefined =
    providers.find((provider) => provider.id === (providerId ?? chosenId)) ??
    providers[0];
  const keyReady = chosen !== undefined && secret.trim().length > 0;
  let ready = keyReady;
  if (custom) ready = customDraft.ready;
  let picker: { id: string; label: string; hint: string }[] = [...providers];
  if (providerId === undefined) picker = apiKeyAndCustomTiles(catalog.data);

  const close = (next: boolean) => {
    if (busy) return;
    if (!next) {
      setChosenId(null);
      setSecret("");
      customDraft.reset();
    }
    onOpenChange(next);
  };

  const saved = async (label: string) => {
    setChosenId(null);
    setSecret("");
    customDraft.reset();
    toast.success(copy.saved(label));
    await queryClient.invalidateQueries({ queryKey: keys.modelCatalog });
    onConnected();
    onOpenChange(false);
  };

  const testAndSave = async () => {
    if (!ready || busy) return;
    setBusy(true);
    try {
      if (custom) {
        await customDraft.save();
        await saved(customDraft.name);
        return;
      }
      if (!keyReady) return;
      const tenantId = await workspaceTenantId();
      const { status } = await productClient().testProvider(tenantId, {
        plugin: chosen.plugin,
        baseURL: chosen.baseURL,
        secret: secret.trim(),
      });
      if (status !== "connected") {
        toast.error(copy.failed[status]);
        return;
      }
      await setCredential({
        plugin: chosen.plugin,
        secret: secret.trim(),
        baseURL: chosen.baseURL,
        label: chosen.label,
      });
      await saved(chosen.label);
    } catch (cause) {
      toast.error(message(cause));
    } finally {
      setBusy(false);
    }
  };

  let step: AddProviderStep;
  if (custom) {
    step = {
      kind: "endpoint",
      form: customDraft.form,
      onBack: () => {
        if (providerId === CUSTOM_ENDPOINT_TILE_ID) {
          close(false);
          return;
        }
        setChosenId(null);
      },
    };
  } else if (providerId) {
    let providerLabel: string | null = null;
    if (chosen !== undefined) providerLabel = chosen.label;
    step = { kind: "key", provider: providerLabel };
  } else {
    step = {
      kind: "pick",
      choices: picker,
      chosenId: chosen?.id,
      onChoose: setChosenId,
    };
  }

  let fault: string | null = null;
  if (catalog.error) fault = message(catalog.error);

  return {
    open,
    onOpenChange: close,
    fault,
    step,
    apiKey: secret,
    onApiKeyChange: setSecret,
    busy,
    ready,
    onSubmit: () => void testAndSave(),
  };
}
