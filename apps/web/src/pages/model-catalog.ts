import { QueryObserver, useQuery, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import {
  ModelLoginPlugin,
  type ModelCatalog,
  type ModelProvider,
  type Tiers,
} from "@corbits-builder/schemas/models";
import { type } from "arktype";
import { wording } from "../config.ts";
import { queryClient } from "../queries/client.ts";
import { keys } from "../queries/keys.ts";
import { productClient } from "../api/transport.ts";
import { workspaceTenantId } from "../api/auth.ts";
import { humanFault } from "../lib/human-fault.ts";

// The picker's tile for a person's own endpoint; no catalog provider has this id.
export const CUSTOM_ENDPOINT_TILE_ID = "custom-endpoint";
export const NO_PROVIDERS: readonly ModelProvider[] = [];

const copy = wording.providers;
const LOGIN_DEADLINE_MS = 5 * 60 * 1000;
const POLL_MS = 1000;

export function message(cause: unknown): string {
  const raw = cause instanceof Error ? cause.message : String(cause);
  if (raw === "invalid_model_login_response") return copy.loginResponseInvalid;
  if (raw === "invalid_model_provider_response")
    return copy.providerResponseInvalid;
  if (/^Request failed \(\d+\)$/.test(raw))
    return humanFault(cause, copy.loginResponseInvalid);
  return humanFault(cause, raw);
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

export type AddProviderDialogProps = {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onConnected: () => void;
  providerId?: string | undefined;
};

export function connected(catalog: ModelCatalog, provider: string): boolean {
  const entry = catalog.providers.find((item) => item.id === provider);
  if (entry === undefined) return false;
  return entry.connections.some((connection) => isConnectionReady(connection));
}

export function available(catalog: ModelCatalog, tiers: Tiers): boolean {
  return Object.values(tiers).every((binding) => {
    if (!connected(catalog, binding.provider)) return false;
    const provider = catalog.providers.find(
      (entry) => entry.id === binding.provider,
    );
    if (provider === undefined) return false;
    return provider.models.some((model) => model.id === binding.model);
  });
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

export class LoginCancelledError extends Error {
  constructor() {
    super("Sign-in cancelled");
    this.name = "LoginCancelledError";
  }
}

export type OAuthLoginOptions = {
  signal?: AbortSignal | undefined;
  onAuthorizeUrl?: ((url: string) => void) | undefined;
};

async function logIn(provider: ModelProvider, options?: OAuthLoginOptions) {
  const tenantId = await workspaceTenantId();
  const client = productClient();
  const plugin = ModelLoginPlugin(provider.plugin);
  if (plugin instanceof type.errors)
    throw new Error(copy.loginUnsupported(provider.label));
  const connection = copy.loginConnection(provider.label);
  const login = await client.startModelLogin(tenantId, plugin, connection);
  if (options?.signal?.aborted) throw new LoginCancelledError();
  options?.onAuthorizeUrl?.(login.authorizeUrl);
  window.open(login.authorizeUrl, "_blank", "noopener");
  const credentialId = await loginCredential(
    tenantId,
    login.loginId,
    Date.now() + LOGIN_DEADLINE_MS,
    options?.signal,
  );
  if (options?.signal?.aborted) throw new LoginCancelledError();
  await client.finishModelLogin(tenantId, plugin, credentialId, connection);
}

/** Runs a server-registered PKCE OAuth login (OpenRouter or Hugging Face) and waits for completion. */
export async function runOAuthLogin(
  plugin: "openrouter" | "huggingface",
  label: string,
  options?: OAuthLoginOptions,
): Promise<void> {
  const tenantId = await workspaceTenantId();
  const client = productClient();
  const login = await client.startModelLogin(tenantId, plugin, label);
  if (options?.signal?.aborted) throw new LoginCancelledError();
  options?.onAuthorizeUrl?.(login.authorizeUrl);
  window.open(login.authorizeUrl, "_blank", "noopener");
  await loginCredential(
    tenantId,
    login.loginId,
    Date.now() + LOGIN_DEADLINE_MS,
    options?.signal,
  );
}

// Polls until the provider login completes in the background tab or hits the deadline.
export function loginCredential(
  tenantId: string,
  loginId: string,
  deadline: number,
  signal?: AbortSignal,
): Promise<string> {
  if (signal?.aborted) return Promise.reject(new LoginCancelledError());
  const observer = new QueryObserver(queryClient, {
    queryKey: keys.modelLogin(loginId),
    queryFn: async ({ signal: querySignal }) => {
      if (Date.now() > deadline) throw new Error(copy.timedOut);
      return productClient().modelLogin(tenantId, loginId, querySignal);
    },
    refetchInterval: POLL_MS,
    refetchIntervalInBackground: true,
    networkMode: "always",
    retry: false,
    gcTime: 0,
    meta: { persist: false },
  });
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      stop();
      void queryClient.cancelQueries({ queryKey: keys.modelLogin(loginId) });
      reject(new LoginCancelledError());
    };
    const cleanup = () => {
      stop();
      signal?.removeEventListener("abort", onAbort);
    };
    const stop = observer.subscribe((result) => {
      const state = result.data;
      if (result.isError) reject(result.error);
      else if (state?.status === "failed") reject(new Error(state.message));
      else if (state?.status === "completed") resolve(state.credentialId);
      else return;
      cleanup();
    });
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

export function useSubscriptionLogins(onConnected: () => void) {
  const catalog = useModelCatalog();
  const queryClient = useQueryClient();
  const [signingIn, setSigningIn] = useState<string | null>(null);
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);
  const logins = providersByKind(catalog.data?.providers, "login");

  const cancelSignIn = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setAuthorizeUrl(null);
    setSigningIn(null);
  };

  const reopenSignIn =
    authorizeUrl === null
      ? undefined
      : () => {
          window.open(authorizeUrl, "_blank", "noopener");
        };

  const signIn = async (id: string) => {
    const provider = logins.find((login) => login.id === id);
    if (provider === undefined) return;
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    setAuthorizeUrl(null);
    setSigningIn(id);
    try {
      await logIn(provider, {
        signal: controller.signal,
        onAuthorizeUrl: (url) => {
          if (abortRef.current === controller) setAuthorizeUrl(url);
        },
      });
      if (controller.signal.aborted) return;
      await queryClient.invalidateQueries({ queryKey: keys.modelCatalog });
      onConnected();
    } catch (cause) {
      if (cause instanceof LoginCancelledError) return;
      toast.error(message(cause));
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setAuthorizeUrl(null);
        setSigningIn(null);
      }
    }
  };

  return { logins, signingIn, signIn, cancelSignIn, reopenSignIn };
}
