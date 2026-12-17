import type {
  ModelCatalog,
  ModelProvider,
} from "@corbits-builder/schemas/models";
import { wording } from "../../../config.ts";
import { CUSTOM_ENDPOINT_TILE_ID } from "../../model-catalog.ts";
import type {
  AddProviderStep,
  OAuthFallbackOption,
  ProviderPickerChoice,
} from "./add-provider-dialog.types.ts";
import type { CustomProviderFields } from "./custom-providers.types.ts";
import {
  findOAuthGateway,
  GATEWAY_PRESETS,
  isDirectCustomTileId,
  OAUTH_GATEWAY_PRESETS,
  type OAuthGatewayPreset,
} from "./provider-presets.ts";

const copy = wording.providers;

export function buildAddProviderStep(params: {
  custom: boolean;
  providerId: string | undefined;
  chosenId: string | undefined;
  chosenLabel: string | undefined;
  chosenKind: "login" | "api_key";
  oauthFallback: OAuthFallbackOption | undefined;
  endpointNotice: string | null;
  picker: readonly ProviderPickerChoice[];
  customForm: CustomProviderFields;
  onBackFromCustom?: (() => void) | undefined;
  /** An API-key provider was picked from the tiles, so its key is asked on a step of its own. */
  keyOpen: boolean;
  onBackFromKey: () => void;
  onChoose: (id: string) => void;
}): AddProviderStep {
  if (params.custom) {
    return {
      kind: "endpoint",
      form: params.customForm,
      notice: params.endpointNotice,
      onBack: params.onBackFromCustom,
    };
  }
  if (params.providerId) {
    return { kind: "key", provider: params.chosenLabel ?? null };
  }
  if (params.keyOpen) {
    return {
      kind: "key",
      provider: params.chosenLabel ?? null,
      onBack: params.onBackFromKey,
    };
  }
  return {
    kind: "pick",
    choices: params.picker,
    chosenId: params.chosenId,
    chosenLabel: params.chosenLabel,
    chosenKind: params.chosenKind,
    oauthFallback: params.oauthFallback,
    onChoose: params.onChoose,
  };
}

export function buildPickerChoices(
  catalog: ModelCatalog | undefined,
  providerId: string | undefined,
  logins: readonly ModelProvider[],
  providers: readonly ModelProvider[],
): ProviderPickerChoice[] {
  if (providerId !== undefined) {
    return providers.map((entry) => ({
      id: entry.id,
      label: entry.label,
      hint: entry.hint,
      group: "api_key",
    }));
  }
  const hasCustom = (catalog?.customApis.length ?? 0) > 0;
  const oauthGatewayChoices: ProviderPickerChoice[] = OAUTH_GATEWAY_PRESETS.map(
    (preset) => ({
      id: preset.id,
      label: preset.label,
      hint: preset.hint,
      group: "gateway",
    }),
  );
  const customChoices: ProviderPickerChoice[] = hasCustom
    ? [
        ...GATEWAY_PRESETS.map((preset) => ({
          id: preset.id,
          label: preset.label,
          hint: preset.hint,
          group: "gateway" as const,
        })),
        {
          id: CUSTOM_ENDPOINT_TILE_ID,
          label: "Custom URL / OpenAI-Compatible",
          hint: copy.custom.tileHint,
          group: "gateway",
        },
      ]
    : [];
  return [
    ...logins.map((entry) => ({
      id: entry.id,
      label: entry.label,
      hint: entry.hint,
      group: "login" as const,
    })),
    ...providers.map((entry) => ({
      id: entry.id,
      label: entry.label,
      hint: entry.hint,
      group: "api_key" as const,
    })),
    ...oauthGatewayChoices,
    ...customChoices,
  ];
}

function isSelectionReady(args: {
  custom: boolean;
  customReady: boolean;
  chosenKind: "login" | "api_key";
  signingIn: string | null;
  keyReady: boolean;
}): boolean {
  if (args.custom) return args.customReady;
  if (args.chosenKind === "login") return args.signingIn === null;
  return args.keyReady;
}

export function resolveDialogSelection(args: {
  providerId: string | undefined;
  chosenId: string | null;
  endpointFallbackId: string | null;
  logins: readonly ModelProvider[];
  providers: readonly ModelProvider[];
  secret: string;
  customReady: boolean;
  signingIn: string | null;
}) {
  const custom =
    isDirectCustomTileId(
      args.providerId ?? args.chosenId,
      CUSTOM_ENDPOINT_TILE_ID,
    ) || args.endpointFallbackId !== null;
  const chosenOAuthGateway = findOAuthGateway(
    args.providerId,
    args.chosenId,
    args.endpointFallbackId,
  );
  const chosenLogin =
    args.providerId === undefined
      ? args.logins.find((entry) => entry.id === args.chosenId)
      : undefined;
  const chosenApiKey =
    args.providers.find((p) => p.id === (args.providerId ?? args.chosenId)) ??
    args.providers[0];
  const chosen = chosenLogin ?? chosenOAuthGateway ?? chosenApiKey;
  const chosenKind: "login" | "api_key" =
    chosenLogin !== undefined || chosenOAuthGateway !== undefined
      ? "login"
      : "api_key";
  const keyReady = chosenApiKey !== undefined && args.secret.trim().length > 0;
  const ready = isSelectionReady({
    custom,
    customReady: args.customReady,
    chosenKind,
    signingIn: args.signingIn,
    keyReady,
  });
  return {
    custom,
    chosenOAuthGateway,
    chosenLogin,
    chosenApiKey,
    chosenId: chosen?.id,
    chosenLabel: chosen?.label,
    chosenKind,
    keyReady,
    ready,
  };
}

export function buildOAuthFallbackOption(
  preset: OAuthGatewayPreset | undefined,
  onFallback: (preset: OAuthGatewayPreset, notice: string | null) => void,
): OAuthFallbackOption | undefined {
  if (preset === undefined) return undefined;
  return {
    hint: preset.fallbackHint,
    actionLabel: preset.fallbackAction,
    onUseApiKey: () => onFallback(preset, null),
  };
}
