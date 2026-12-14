import { useState } from "react";
import type {
  ModelCatalog,
  ModelProvider,
} from "@corbits-builder/schemas/models";
import { wording } from "../../../config.ts";
import type { AddProviderDialogProps } from "./add-provider-dialog.model.ts";
import {
  CUSTOM_ENDPOINT_TILE_ID,
  message,
  useModelCatalog,
  useSubscriptionLogins,
} from "../../model-catalog.ts";
import { useProfiles } from "../profiles/profiles.model.ts";
import type {
  ActiveModelSummary,
  ProviderItem,
  ProviderStatus,
  ProvidersSectionViewProps,
  RoutingTierItem,
} from "./providers.types.ts";

const TIER_ORDER: Readonly<Record<string, number>> = {
  max: 0,
  high: 1,
  medium: 2,
  low: 3,
};

function activeProviderLabels(
  profiles: ReturnType<typeof useProfiles>,
): { labels: ReadonlySet<string>; allNull: boolean } | null {
  const active = profiles.list?.profiles.find((entry) => entry.active);
  if (active === undefined) return null;
  const labels = new Set<string>();
  let allNull = true;
  for (const tier of active.tiers) {
    if (tier.provider !== null) {
      allNull = false;
      labels.add(tier.provider);
    }
  }
  return { labels, allNull };
}

function providerStatus(
  provider: ModelProvider,
  activeInfo: { labels: ReadonlySet<string>; allNull: boolean } | null,
): ProviderStatus {
  const connected = provider.connections.some(
    (connection) => connection.status === "connected",
  );
  if (connected) {
    if (
      activeInfo !== null &&
      (activeInfo.allNull || activeInfo.labels.has(provider.label))
    ) {
      return "active";
    }
    return "connected";
  }
  const reported = provider.connections.find(
    (connection) => connection.status !== undefined,
  )?.status;
  return reported ?? "not_connected";
}

function builtInProviders(
  catalog: ModelCatalog,
  activeInfo: { labels: ReadonlySet<string>; allNull: boolean } | null,
): ProviderItem[] {
  return catalog.providers
    .filter(
      (provider): provider is ModelProvider & { kind: "api_key" | "login" } =>
        provider.kind === "api_key" || provider.kind === "login",
    )
    .map((provider) => {
      const note =
        provider.connections.find((connection) => connection.note)?.note ??
        null;
      return {
        id: provider.id,
        label: provider.label,
        hint: provider.hint,
        kind: provider.kind,
        status: providerStatus(provider, activeInfo),
        source: note,
      };
    });
}

function customProvidersOf(catalog: ModelCatalog): ModelProvider[] {
  return catalog.providers.filter((provider) => provider.kind === "custom");
}

function resolveRouteProvider(
  providerLabel: string | null,
  catalog: ModelCatalog | undefined,
): { id: string; label: string } {
  const providers = catalog?.providers ?? [];
  if (providerLabel !== null) {
    const matched = providers.find((entry) => entry.label === providerLabel);
    return {
      id: matched?.id ?? providerLabel.toLowerCase(),
      label: matched?.label ?? providerLabel,
    };
  }
  const sole =
    providers.find((entry) =>
      entry.connections.some((conn) => conn.status === "connected"),
    ) ?? providers[0];
  return {
    id: sole?.id ?? "custom-endpoint",
    label: sole?.label ?? wording.providers.provider,
  };
}

function routesOf(
  active: NonNullable<ReturnType<typeof useProfiles>["list"]>["profiles"][number] | undefined,
  catalog: ModelCatalog | undefined,
): RoutingTierItem[] {
  if (active === undefined) return [];
  return [...active.tiers]
    .sort((a, b) => (TIER_ORDER[a.id] ?? 99) - (TIER_ORDER[b.id] ?? 99))
    .map((tier) => {
      const target = resolveRouteProvider(tier.provider, catalog);
      return {
        id: tier.id,
        tierLabel: tier.label,
        roles: tier.roles,
        modelLabel: tier.model,
        effort: tier.effort,
        providerId: target.id,
        providerLabel: target.label,
      };
    });
}

function activeModelOf(
  profiles: ReturnType<typeof useProfiles>,
  catalog: ModelCatalog | undefined,
): ActiveModelSummary | null {
  if (profiles.list === null) return null;
  const runnable = profiles.list.profiles.filter((entry) => entry.runnable);
  if (runnable.length === 0) return null;
  const active = profiles.list.profiles.find((entry) => entry.active);
  const activeHint =
    active === undefined
      ? null
      : (active.hint ?? (active.own ? wording.profiles.yours : null));
  return {
    activeId: active?.id ?? null,
    activeLabel: active?.label ?? null,
    activeHint,
    options: runnable.map((entry) => ({ id: entry.id, label: entry.label })),
    routes: routesOf(active, catalog),
    notice: profiles.list.notice,
    fault: profiles.choiceFault,
    onSelect: profiles.list.onUse,
  };
}

export function useProvidersSection(onChanged: () => void): {
  view: Omit<
    ProvidersSectionViewProps,
    "customEndpoints" | "addDialog" | "profiles"
  >;
  customProviders: readonly ModelProvider[];
  addDialog: AddProviderDialogProps;
} {
  const catalog = useModelCatalog();
  const profiles = useProfiles();
  const { signingIn, signIn } = useSubscriptionLogins(onChanged);
  const [addModal, setAddModal] = useState<{
    open: boolean;
    providerId?: string;
  }>({ open: false });
  const [routingOpen, setRoutingOpen] = useState(false);

  const activeInfo = activeProviderLabels(profiles);
  const providers =
    catalog.data === undefined
      ? []
      : builtInProviders(catalog.data, activeInfo);
  const customProviders =
    catalog.data === undefined ? [] : customProvidersOf(catalog.data);

  return {
    view: {
      loading: catalog.isPending,
      fault: catalog.error ? message(catalog.error) : null,
      providers,
      signingIn,
      onSignIn: (id) => void signIn(id),
      onConnectProvider: (id) => setAddModal({ open: true, providerId: id }),
      onAddProvider: () => setAddModal({ open: true }),
      canAddCustom: (catalog.data?.customApis.length ?? 0) > 0,
      onAddCustom: () =>
        setAddModal({ open: true, providerId: CUSTOM_ENDPOINT_TILE_ID }),
      activeModel: activeModelOf(profiles, catalog.data),
      routingOpen,
      onRoutingOpenChange: setRoutingOpen,
    },
    customProviders,
    addDialog: {
      open: addModal.open,
      onOpenChange: (open) => {
        if (!open) setAddModal({ open: false });
      },
      onConnected: onChanged,
      providerId: addModal.providerId,
    },
  };
}
