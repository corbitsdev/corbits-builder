import { tenantPath, type ClientDeps, type ProductApiClient } from "./shared";

function settingsPath(tenantId: string, projectId?: string) {
  return `${tenantPath(tenantId)}/settings/${projectId ? `projects/${encodeURIComponent(projectId)}` : "tenant"}`;
}

function personalSettingsPath(tenantId: string) {
  return `${tenantPath(tenantId)}/settings/me`;
}

function customProvidersPath(tenantId: string, providerId?: string) {
  return `${tenantPath(tenantId)}/settings/custom-providers${providerId ? `/${encodeURIComponent(providerId)}` : ""}`;
}

export function buildSettingsMethods(
  deps: ClientDeps,
): Pick<
  ProductApiClient,
  | "settings"
  | "saveSettings"
  | "preferenceRegistry"
  | "pluginCredentials"
  | "modelCatalog"
  | "testProvider"
  | "createCustomProvider"
  | "updateCustomProvider"
  | "removeCustomProvider"
  | "personalSettings"
  | "savePersonalSettings"
  | "downloadDiagnostics"
> {
  const { request, download } = deps;
  return {
    settings(tenantId, projectId, signal) {
      return request(settingsPath(tenantId, projectId), signal);
    },
    saveSettings(tenantId, projectId, input, signal) {
      return request(
        `${settingsPath(tenantId, projectId)}/save`,
        signal,
        input,
      );
    },
    preferenceRegistry(tenantId, signal) {
      return request(`${tenantPath(tenantId)}/settings/preferences`, signal);
    },
    pluginCredentials(tenantId, signal) {
      return request(
        `${tenantPath(tenantId)}/settings/plugin-credentials`,
        signal,
      );
    },
    modelCatalog(tenantId, signal) {
      return request(`${tenantPath(tenantId)}/settings/models`, signal);
    },
    testProvider(tenantId, input, signal) {
      return request(
        `${tenantPath(tenantId)}/settings/providers/test`,
        signal,
        input,
      );
    },
    createCustomProvider(tenantId, input, signal) {
      return request(customProvidersPath(tenantId), signal, input);
    },
    updateCustomProvider(tenantId, providerId, input, signal) {
      return request(customProvidersPath(tenantId, providerId), signal, input);
    },
    removeCustomProvider(tenantId, providerId, signal) {
      return request(
        customProvidersPath(tenantId, providerId),
        signal,
        null,
        "DELETE",
      );
    },
    personalSettings(tenantId, signal) {
      return request(personalSettingsPath(tenantId), signal);
    },
    savePersonalSettings(tenantId, input, signal) {
      return request(`${personalSettingsPath(tenantId)}/save`, signal, input);
    },
    downloadDiagnostics(tenantId, signal) {
      return download(
        `${tenantPath(tenantId)}/settings/diagnostics`,
        "diagnostics.zip",
        signal,
      );
    },
  };
}
