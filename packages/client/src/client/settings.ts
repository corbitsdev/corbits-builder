import { PluginSettingsList } from "@corbits-builder/schemas/plugin-settings";
import { tenantPath, type ClientDeps, type ProductApiClient } from "./shared";

function settingsPath(tenantId: string, projectId?: string) {
  if (!projectId) return `${tenantPath(tenantId)}/settings/tenant`;
  return `${tenantPath(tenantId)}/settings/projects/${encodeURIComponent(projectId)}`;
}

function personalSettingsPath(tenantId: string) {
  return `${tenantPath(tenantId)}/settings/me`;
}

function customProvidersPath(tenantId: string, providerId?: string) {
  const path = `${tenantPath(tenantId)}/settings/custom-providers`;
  if (!providerId) return path;
  return `${path}/${encodeURIComponent(providerId)}`;
}

export function buildSettingsMethods(
  deps: ClientDeps,
): Pick<
  ProductApiClient,
  | "settings"
  | "saveSettings"
  | "preferenceRegistry"
  | "pluginSettings"
  | "pluginCredentials"
  | "modelCatalog"
  | "testProvider"
  | "createCustomProvider"
  | "updateCustomProvider"
  | "removeCustomProvider"
  | "personalSettings"
  | "savePersonalSettings"
> {
  const { request } = deps;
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
    async pluginSettings(tenantId, signal) {
      const listed = await request(
        `${tenantPath(tenantId)}/settings/plugins`,
        signal,
      );
      return PluginSettingsList.assert(listed);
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
  };
}
