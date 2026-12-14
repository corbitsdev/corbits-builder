import type { ReactNode } from "react";

/** What the last check of a connection's key found. */
export type KeyCheck = "connected" | "refused" | "unavailable" | "unconfigured";

/** Visual status of a built-in provider row. */
export type ProviderStatus = "active" | "not_connected" | KeyCheck;

/** A built-in model provider (API key or subscription login). */
export type ProviderItem = {
  id: string;
  label: string;
  hint: string;
  kind: "api_key" | "login";
  status: ProviderStatus;
  /** Where the connection comes from when the person did not make it, such as server keys. */
  source: string | null;
};

/** One model tier route shown in the visual routing map. */
export type RoutingTierItem = {
  id: string;
  tierLabel: string;
  roles: readonly string[];
  modelLabel: string;
  effort: string | null;
  providerId: string;
  providerLabel: string;
};

/** Compact summary of the active model profile shown in the routing map. */
export type ActiveModelSummary = {
  activeId: string | null;
  activeLabel: string | null;
  activeHint: string | null;
  options: readonly { id: string; label: string }[];
  routes: readonly RoutingTierItem[];
  notice: string | null;
  fault: string | null;
  onSelect: (profileId: string) => void;
};

export type ProvidersSectionViewProps = {
  /** The providers are still being read. */
  loading: boolean;
  /** Why they could not be read; what an earlier read found stays under it. */
  fault: string | null;
  /** Built-in providers (API key and subscription login) in catalog order. */
  providers: readonly ProviderItem[];
  /** The login whose sign-in is under way in the provider's tab; login buttons wait for it. */
  signingIn: string | null;
  onSignIn: (id: string) => void;
  onConnectProvider: (id: string) => void;
  /** Open the Add Provider picker dialog. */
  onAddProvider: () => void;
  /** Connected custom endpoints, each rendered by its own row component. */
  customEndpoints: readonly { id: string; endpoint: ReactNode }[];
  /** Whether the server supports adding custom endpoints. */
  canAddCustom: boolean;
  onAddCustom: () => void;
  /** The Add provider dialog. */
  addDialog: ReactNode;
  /** Active model profile and tier routing map; null when no provider is connected yet. */
  activeModel: ActiveModelSummary | null;
  /** Whether the Advanced routing (Profiles) dialog is open. */
  routingOpen: boolean;
  onRoutingOpenChange: (open: boolean) => void;
  /** Full profile editor rendered inside the Advanced routing dialog. */
  profiles: ReactNode;
};
