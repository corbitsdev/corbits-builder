import { useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { toast } from "sonner";
import type {
  ModelCatalog,
  ModelPreset,
  ModelProvider,
} from "@corbits-builder/schemas/models";
import { wording } from "../../../config.ts";
import { keys } from "../../../queries/keys.ts";
import { setCredential, testProvider } from "../../../api/settings.ts";
import { workspaceTenantId } from "../../../api/auth.ts";
import { ProductApiError } from "../../../api/transport.ts";
import { responseCode } from "../../../lib/human-fault.ts";
import type { AddProviderDialogViewProps } from "./add-provider-dialog.types.ts";
import {
  buildAddProviderStep,
  buildOAuthFallbackOption,
  buildPickerChoices,
  resolveDialogSelection,
} from "./add-provider-selection.ts";
import { useCustomProviderDraft } from "./custom-providers.model.ts";
import {
  GATEWAY_PRESET_BY_ID,
  type OAuthGatewayPreset,
} from "./provider-presets.ts";
import {
  CUSTOM_ENDPOINT_TILE_ID,
  LoginCancelledError,
  message,
  providersByKind,
  runOAuthLogin,
  useModelCatalog,
  useSubscriptionLogins,
  type AddProviderDialogProps,
} from "../../model-catalog.ts";

export type { AddProviderDialogProps };

const copy = wording.providers;
const NO_CUSTOM_APIS: ModelCatalog["customApis"] = [];
const NO_MODEL_PRESETS: readonly ModelPreset[] = [];

async function testAndSaveApiKey(
  chosen: ModelProvider,
  secret: string,
): Promise<boolean> {
  const tenantId = await workspaceTenantId();
  const trimmed = secret.trim();
  const { status } = await testProvider(tenantId, {
    plugin: chosen.plugin,
    baseURL: chosen.baseURL,
    secret: trimmed,
  });
  if (status !== "connected") {
    toast.error(copy.failed[status]);
    return false;
  }
  await setCredential({
    plugin: chosen.plugin,
    secret: trimmed,
    baseURL: chosen.baseURL,
    label: chosen.label,
  });
  return true;
}

function applyTileChoice(
  id: string,
  currentId: string | undefined,
  customDraft: ReturnType<typeof useCustomProviderDraft>,
  onResetFallback: () => void,
  onClearSecret: () => void,
  setChosenId: (id: string | null) => void,
) {
  onResetFallback();
  if (id !== currentId) onClearSecret();
  const preset = GATEWAY_PRESET_BY_ID.get(id);
  if (preset !== undefined) customDraft.prefill(preset.prefill);
  else if (id === CUSTOM_ENDPOINT_TILE_ID) customDraft.reset();
  setChosenId(id);
}

async function runProviderSave(args: {
  selection: ReturnType<typeof resolveDialogSelection>;
  customDraft: ReturnType<typeof useCustomProviderDraft>;
  secret: string;
  signIn: (id: string) => Promise<void>;
  oauthSignal: AbortSignal;
  onAuthorizeUrl: (url: string) => void;
  onOAuthFallback: (preset: OAuthGatewayPreset, notice: string | null) => void;
  onSaved: (label: string) => Promise<void>;
}) {
  const { chosenOAuthGateway, chosenLogin, chosenApiKey, custom, keyReady } =
    args.selection;
  if (chosenOAuthGateway !== undefined) {
    try {
      await runOAuthLogin(chosenOAuthGateway.plugin, chosenOAuthGateway.label, {
        signal: args.oauthSignal,
        onAuthorizeUrl: args.onAuthorizeUrl,
      });
      await args.onSaved(chosenOAuthGateway.label);
    } catch (cause) {
      if (
        chosenOAuthGateway.plugin === "huggingface" &&
        cause instanceof ProductApiError &&
        (await responseCode(cause)) === "hf_oauth_not_configured"
      ) {
        args.onOAuthFallback(chosenOAuthGateway, copy.hfOAuthNotConfigured);
        return;
      }
      throw cause;
    }
    return;
  }
  if (chosenLogin !== undefined) {
    await args.signIn(chosenLogin.id);
    return;
  }
  if (custom) {
    await args.customDraft.save();
    await args.onSaved(args.customDraft.name);
    return;
  }
  if (
    keyReady &&
    chosenApiKey !== undefined &&
    (await testAndSaveApiKey(chosenApiKey, args.secret))
  ) {
    await args.onSaved(chosenApiKey.label);
  }
}

async function submitAddProvider(args: {
  selection: ReturnType<typeof resolveDialogSelection>;
  customDraft: ReturnType<typeof useCustomProviderDraft>;
  secret: string;
  signIn: (id: string) => Promise<void>;
  oauthSignal: AbortSignal;
  onAuthorizeUrl: (url: string) => void;
  queryClient: ReturnType<typeof useQueryClient>;
  onReset: () => void;
  onFallback: (preset: OAuthGatewayPreset, notice: string | null) => void;
  onConnected: () => void;
  onClose: () => void;
  setBusy: (busy: boolean) => void;
  onOAuthDone: () => void;
}) {
  args.setBusy(true);
  try {
    await runProviderSave({
      selection: args.selection,
      customDraft: args.customDraft,
      secret: args.secret,
      signIn: args.signIn,
      oauthSignal: args.oauthSignal,
      onAuthorizeUrl: args.onAuthorizeUrl,
      onOAuthFallback: args.onFallback,
      onSaved: async (label) => {
        args.onReset();
        toast.success(copy.saved(label));
        await Promise.all([
          args.queryClient.invalidateQueries({ queryKey: keys.modelCatalog }),
          args.queryClient.invalidateQueries({
            queryKey: keys.modelChoiceField,
          }),
        ]);
        args.onConnected();
        args.onClose();
      },
    });
  } catch (cause) {
    if (cause instanceof LoginCancelledError) return;
    toast.error(message(cause));
  } finally {
    args.onOAuthDone();
    args.setBusy(false);
  }
}

function useGatewayOAuth() {
  const [waiting, setWaiting] = useState(false);
  const [authorizeUrl, setAuthorizeUrl] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const cancel = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setWaiting(false);
    setAuthorizeUrl(null);
  };

  const begin = (isGatewayOAuth: boolean) => {
    abortRef.current?.abort();
    const controller = new AbortController();
    abortRef.current = controller;
    if (isGatewayOAuth) {
      setWaiting(true);
      setAuthorizeUrl(null);
    }
    return {
      signal: controller.signal,
      onAuthorizeUrl: (url: string) => {
        if (abortRef.current === controller) setAuthorizeUrl(url);
      },
      onDone: () => {
        if (abortRef.current !== controller) return;
        abortRef.current = null;
        setWaiting(false);
        setAuthorizeUrl(null);
      },
    };
  };

  const reopen =
    authorizeUrl === null
      ? undefined
      : () => {
          window.open(authorizeUrl, "_blank", "noopener");
        };

  return { waiting, reopen, begin, cancel };
}

export function useAddProviderDialog(
  props: AddProviderDialogProps,
): AddProviderDialogViewProps {
  const { open, onOpenChange, onConnected, providerId } = props;
  const catalog = useModelCatalog();
  const queryClient = useQueryClient();
  const providers = providersByKind(catalog.data?.providers, "api_key");
  const { logins, signingIn, signIn, cancelSignIn, reopenSignIn } =
    useSubscriptionLogins(() => {
      onConnected();
      onOpenChange(false);
    });
  const gatewayOAuth = useGatewayOAuth();
  const [chosenId, setChosenId] = useState<string | null>(null);
  const [fallback, setFallback] = useState<{
    id: string;
    notice: string | null;
  } | null>(null);
  const [secret, setSecret] = useState("");
  const [keyOpen, setKeyOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const customDraft = useCustomProviderDraft(
    catalog.data?.customApis ?? NO_CUSTOM_APIS,
    undefined,
    catalog.data?.modelPresets ?? NO_MODEL_PRESETS,
  );
  const selection = resolveDialogSelection({
    providerId,
    chosenId,
    endpointFallbackId: fallback?.id ?? null,
    logins,
    providers,
    secret,
    customReady: customDraft.ready,
    signingIn,
  });

  const reset = () => {
    setChosenId(null);
    setKeyOpen(false);
    setFallback(null);
    setSecret("");
    customDraft.reset();
  };
  const openFallback = (preset: OAuthGatewayPreset, notice: string | null) => {
    setSecret("");
    customDraft.prefill(preset.prefill);
    setFallback({ id: preset.id, notice });
  };
  const backFromCustom = () => {
    const fromFallback = fallback !== null;
    setSecret("");
    customDraft.reset();
    setFallback(null);
    if (!fromFallback) setChosenId(null);
  };
  const waitingForOAuth = signingIn !== null || gatewayOAuth.waiting;

  return {
    open,
    onOpenChange: (next) => {
      if (!next && waitingForOAuth) {
        cancelSignIn();
        gatewayOAuth.cancel();
        setBusy(false);
        reset();
        onOpenChange(false);
        return;
      }
      if (busy || waitingForOAuth) return;
      if (!next) reset();
      onOpenChange(next);
    },
    fault: catalog.error ? message(catalog.error) : null,
    step: buildAddProviderStep({
      custom: selection.custom,
      providerId,
      // Nothing shows as picked until a tile is, though the key step falls back to the first.
      chosenId: chosenId === null ? undefined : selection.chosenId,
      chosenLabel: selection.chosenLabel,
      chosenKind: selection.chosenKind,
      oauthFallback: buildOAuthFallbackOption(
        selection.chosenOAuthGateway,
        openFallback,
      ),
      endpointNotice: fallback?.notice ?? null,
      picker: buildPickerChoices(catalog.data, providerId, logins, providers),
      customForm: customDraft.form,
      onBackFromCustom:
        providerId === CUSTOM_ENDPOINT_TILE_ID ? undefined : backFromCustom,
      keyOpen,
      onBackFromKey: () => {
        setSecret("");
        setKeyOpen(false);
        setChosenId(null);
      },
      onChoose: (id) => {
        applyTileChoice(
          id,
          selection.chosenId,
          customDraft,
          () => setFallback(null),
          () => setSecret(""),
          setChosenId,
        );
        if (providers.some((entry) => entry.id === id)) setKeyOpen(true);
      },
    }),
    apiKey: secret,
    onApiKeyChange: setSecret,
    busy: busy || waitingForOAuth,
    canCancel: waitingForOAuth,
    onReopenSignIn: reopenSignIn ?? gatewayOAuth.reopen,
    ready: selection.ready,
    onSubmit: () => {
      if (!selection.ready || busy || waitingForOAuth) return;
      const run = gatewayOAuth.begin(
        selection.chosenOAuthGateway !== undefined,
      );
      void submitAddProvider({
        selection,
        customDraft,
        secret,
        signIn,
        oauthSignal: run.signal,
        onAuthorizeUrl: run.onAuthorizeUrl,
        queryClient,
        onReset: reset,
        onFallback: openFallback,
        onConnected,
        onClose: () => onOpenChange(false),
        setBusy,
        onOAuthDone: run.onDone,
      });
    },
  };
}
