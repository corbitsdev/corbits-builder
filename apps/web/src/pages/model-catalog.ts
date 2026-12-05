import { QueryObserver, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import {
  ModelLoginPlugin,
  type ModelCatalog,
  type ModelProvider,
} from "@corbits-builder/schemas/models";
import { type } from "arktype";
import { wording } from "../config.ts";
import { queryClient } from "../queries/client.ts";
import { keys } from "../queries/keys.ts";
import { productClient } from "../api/transport.ts";
import { workspaceTenantId } from "../api/auth.ts";

// The picker's tile for a person's own endpoint; no catalog provider has this id.
export const CUSTOM_ENDPOINT_TILE_ID = "custom-endpoint";
export const NO_PROVIDERS: readonly ModelProvider[] = [];

const copy = wording.providers;
const LOGIN_DEADLINE_MS = 5 * 60 * 1000;
const POLL_MS = 1000;

export function message(cause: unknown): string {
  if (cause instanceof Error) return cause.message;
  return String(cause);
}

export function isConnectionReady(connection: {
  credentialSet: boolean;
  status?: string;
  keyless?: boolean;
}): boolean {
  if (connection.status === "connected") return true;
  if (connection.status !== undefined) return false;
  // A custom endpoint is not probed on read, so its saved key or keyless flag is what is known.
  return connection.credentialSet || connection.keyless === true;
}

export function providersByKind(
  providers: readonly ModelProvider[] | undefined,
  kind: ModelProvider["kind"],
): readonly ModelProvider[] {
  if (providers === undefined) return NO_PROVIDERS;
  return providers.filter((provider) => provider.kind === kind);
}

export function apiKeyAndCustomTiles(
  catalog: Pick<ModelCatalog, "providers" | "customApis"> | undefined,
): { id: string; label: string; hint: string }[] {
  if (catalog === undefined) return [];
  const tiles: { id: string; label: string; hint: string }[] = [
    ...providersByKind(catalog.providers, "api_key"),
  ];
  if (catalog.customApis.length > 0) {
    tiles.push({
      id: CUSTOM_ENDPOINT_TILE_ID,
      label: copy.custom.tile,
      hint: copy.custom.tileHint,
    });
  }
  return tiles;
}

export function useModelCatalog() {
  return useQuery({
    queryKey: keys.modelCatalog,
    queryFn: async () =>
      productClient().modelCatalog(await workspaceTenantId()),
  });
}

async function logIn(provider: ModelProvider) {
  const tenantId = await workspaceTenantId();
  const client = productClient();
  const plugin = ModelLoginPlugin(provider.plugin);
  if (plugin instanceof type.errors)
    throw new Error(copy.loginUnsupported(provider.label));
  const connection = copy.loginConnection(provider.label);
  const login = await client.startModelLogin(tenantId, plugin, connection);
  window.open(login.authorizeUrl, "_blank", "noopener");
  const credentialId = await loginCredential(
    tenantId,
    login.loginId,
    Date.now() + LOGIN_DEADLINE_MS,
  );
  await client.finishModelLogin(tenantId, plugin, credentialId, connection);
}

// Polls until the provider login completes in the background tab or hits the deadline.
export function loginCredential(
  tenantId: string,
  loginId: string,
  deadline: number,
): Promise<string> {
  const observer = new QueryObserver(queryClient, {
    queryKey: keys.modelLogin(loginId),
    queryFn: async ({ signal }) => {
      if (Date.now() > deadline) throw new Error(copy.timedOut);
      return productClient().modelLogin(tenantId, loginId, signal);
    },
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: true,
    networkMode: "always",
    retry: false,
    gcTime: 0,
    meta: { persist: false },
  });
  return new Promise((resolve, reject) => {
    const stop = observer.subscribe((result) => {
      const state = result.data;
      if (result.isError) reject(result.error);
      else if (state?.status === "failed") reject(new Error(state.message));
      else if (state?.status === "completed") resolve(state.credentialId);
      else return;
      stop();
    });
  });
}

export function useSubscriptionLogins(onConnected: () => void) {
  const catalog = useModelCatalog();
  const queryClient = useQueryClient();
  const [signingIn, setSigningIn] = useState<string | null>(null);
  const logins = providersByKind(catalog.data?.providers, "login");

  const signIn = async (id: string) => {
    const provider = logins.find((login) => login.id === id);
    if (provider === undefined) return;
    setSigningIn(id);
    try {
      await logIn(provider);
      await queryClient.invalidateQueries({ queryKey: keys.modelCatalog });
      onConnected();
    } catch (cause) {
      toast.error(message(cause));
    } finally {
      setSigningIn(null);
    }
  };

  return { logins, signingIn, signIn };
}
