import { queryOptions } from "@tanstack/react-query";
import { productClient } from "../api/transport.ts";
import { workspaceTenantId } from "../api/auth.ts";
import { keys } from "./keys.ts";

export const pluginSettingsQuery = queryOptions({
  queryKey: keys.pluginSettings,
  // Saved rows can hold people's names and email addresses, so they stay out of browser storage.
  meta: { persist: false },
  queryFn: async () =>
    productClient().pluginSettings(await workspaceTenantId()),
});
