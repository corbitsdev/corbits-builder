import { useState } from "react";
import type { AddProviderDialogProps } from "./settings/add-provider-dialog.model.ts";
import {
  apiKeyAndCustomTiles,
  isConnectionReady,
  useModelCatalog,
  useSubscriptionLogins,
} from "./model-catalog.ts";
import type {
  EnableAiDialogViewProps,
  ModelSetupViewProps,
  ProviderTilesProps,
} from "./model-setup.view.tsx";

export const MODEL_SETUP_LATER_KEY = "sb.model-setup.later";

export type EnableAiDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
};

export type ModelSetupProps = {
  onConnected: () => void;
  onLater: () => void;
};

export function modelSetupDeferred(): boolean {
  try {
    return sessionStorage.getItem(MODEL_SETUP_LATER_KEY) === "1";
  } catch (error) {
    console.warn(
      "Browser storage is unavailable; model setup asks again.",
      error,
    );
    return false;
  }
}

export function clearModelSetupDeferral(): void {
  try {
    sessionStorage.removeItem(MODEL_SETUP_LATER_KEY);
  } catch (error) {
    // Unavailable storage never held the deferral either.
    console.warn("Browser storage is unavailable.", error);
  }
}

export function needsModelSetup(
  providers: readonly {
    connections: readonly {
      credentialSet: boolean;
      status?: string;
      keyless?: boolean;
    }[];
  }[],
): boolean {
  return !providers.some((provider) =>
    provider.connections.some(
      (connection) =>
        isConnectionReady(connection) ||
        (connection.credentialSet && connection.status !== "unavailable"),
    ),
  );
}

function useProviderTiles(onConnected: () => void): {
  providers: ProviderTilesProps;
  providerDialog: AddProviderDialogProps;
} {
  const catalog = useModelCatalog();
  const { logins, signingIn, signIn } = useSubscriptionLogins(onConnected);
  const [keyOpen, setKeyOpen] = useState(false);
  const [keyProviderId, setKeyProviderId] = useState<string>();
  let fault: string | null = null;
  if (catalog.error) fault = catalog.error.message;
  let tiles: ProviderTilesProps["tiles"] = null;
  if (catalog.data !== undefined) {
    tiles = {
      logins,
      apiKeys: apiKeyAndCustomTiles(catalog.data),
    };
  }
  return {
    providers: {
      fault,
      tiles,
      signingIn,
      onSignIn: (id) => void signIn(id),
      onAddKey: (id) => {
        setKeyProviderId(id);
        setKeyOpen(true);
      },
    },
    providerDialog: {
      providerId: keyProviderId,
      open: keyOpen,
      onOpenChange: setKeyOpen,
      onConnected,
    },
  };
}

export function useModelSetup({ onConnected, onLater }: ModelSetupProps): {
  view: ModelSetupViewProps;
  providerDialog: AddProviderDialogProps;
} {
  const { providers, providerDialog } = useProviderTiles(() => {
    clearModelSetupDeferral();
    onConnected();
  });
  return {
    view: {
      providers,
      onLater: () => {
        try {
          sessionStorage.setItem(MODEL_SETUP_LATER_KEY, "1");
        } catch (error) {
          console.warn(
            "Browser storage refused the deferral; model setup asks again next visit.",
            error,
          );
        }
        onLater();
      },
    },
    providerDialog,
  };
}

export function useEnableAiDialog({
  open,
  onOpenChange,
}: EnableAiDialogProps): {
  view: EnableAiDialogViewProps;
  providerDialog: AddProviderDialogProps;
} {
  const { providers, providerDialog } = useProviderTiles(() => {
    clearModelSetupDeferral();
    onOpenChange(false);
  });
  return { view: { open, onOpenChange, providers }, providerDialog };
}
