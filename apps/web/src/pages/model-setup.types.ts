import type { ModelProvider } from "@corbits-builder/schemas/models";

export type ProviderTile = Pick<ModelProvider, "id" | "label" | "kind">;

export type ProviderTilesProps = {
  /** Why the providers could not be read; it stands above whatever tiles the last read left. */
  fault: string | null;
  /** The providers to connect, by how each connects; null until they have been read. */
  tiles: {
    logins: readonly ProviderTile[];
    apiKeys: readonly ProviderTile[];
  } | null;
  /** The login whose sign-in is in flight; every tile waits until it ends. */
  signingIn: string | null;
  onSignIn: (id: string) => void;
  onAddKey: (id: string) => void;
};

export type ModelSetupViewProps = {
  providers: ProviderTilesProps;
  onLater: () => void;
};

export type EnableAiDialogViewProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  providers: ProviderTilesProps;
};
