import { queryOptions, useQuery } from "@tanstack/react-query";
import type { AppFolderIsolation } from "@corbits-builder/schemas/project";
import type { SettingsFields } from "@corbits-builder/schemas/settings";
import { workspaceTenantId } from "../api/auth.ts";
import { inspectAppFolder } from "../api/projects.ts";
import { personalSettings } from "../api/settings.ts";
import { keys } from "./keys.ts";

export type AppFoldersField = NonNullable<SettingsFields["appFolders"]>;

export const EMPTY_APP_FOLDERS_FIELD: AppFoldersField = {
  value: null,
  version: 0,
};

/** The projects folder and the default sandbox mode as the person saved them, read only while `enabled`. */
export function useAppFolders(enabled: boolean) {
  return useQuery({
    queryKey: keys.appFolders,
    meta: { persist: false },
    enabled,
    queryFn: async ({ signal }): Promise<AppFoldersField> => {
      const record = await personalSettings(await workspaceTenantId(), signal);
      return record.fields.appFolders ?? EMPTY_APP_FOLDERS_FIELD;
    },
  });
}

/** The mode a new project's coder runs in unless the person chooses another for it. */
export const defaultIsolation = (
  field: AppFoldersField | undefined,
): AppFolderIsolation => field?.value?.isolation ?? "sandbox";

/**
 * What creating a project would find in the folder at `path`, or in the projects folder. Read again
 * when the window comes back into focus, since the person changes a folder outside the app.
 */
export const appFolderInspectionQuery = (path: string | null) =>
  queryOptions({
    queryKey: keys.appFolderInspection(path),
    meta: { persist: false },
    queryFn: ({ signal }) =>
      inspectAppFolder(path === null ? {} : { path }, signal),
  });
