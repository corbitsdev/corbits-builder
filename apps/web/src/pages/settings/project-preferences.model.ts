import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { AppFolderSettings } from "@corbits-builder/schemas/settings";
import { workspaceTenantId } from "../../api/auth.ts";
import { savePersonalSettings } from "../../api/settings.ts";
import { wording } from "../../config.ts";
import { desktopBridge } from "../../lib/desktop-bridge.ts";
import { humanFault } from "../../lib/human-fault.ts";
import {
  appFolderInspectionQuery,
  EMPTY_APP_FOLDERS_FIELD,
  defaultIsolation,
  useAppFolders,
  type AppFoldersField,
} from "../../queries/app-folders.ts";
import { keys } from "../../queries/keys.ts";
import { useServerFeatures } from "../../queries/server-features.ts";
import type { ProjectPreferencesViewProps } from "./project-preferences.types.ts";

const text = wording.settings.projectPreferences;

async function saveAppFolders(
  current: AppFoldersField,
  patch: AppFolderSettings,
) {
  const receipt = await savePersonalSettings(await workspaceTenantId(), {
    command: "save_settings",
    idempotencyKey: crypto.randomUUID(),
    fields: {
      appFolders: {
        value: { ...current.value, ...patch },
        baseVersion: current.version,
      },
    },
  });
  return {
    field: receipt.record.fields.appFolders ?? EMPTY_APP_FOLDERS_FIELD,
    conflict: receipt.conflicts.length > 0,
  };
}

function saveFault(
  error: Error | null,
  conflict: boolean | undefined,
): string | null {
  if (error !== null) return humanFault(error, text.saveFailed);
  return conflict === true ? text.changedElsewhere : null;
}

/** The projects folder and the default sandbox mode; null where the server takes no folders. */
export function useProjectPreferences(): ProjectPreferencesViewProps | null {
  const queryClient = useQueryClient();
  const takesFolders = useServerFeatures().data?.appFolder === true;
  const field = useAppFolders(takesFolders);
  const inspection = useQuery({
    ...appFolderInspectionQuery(null),
    enabled: takesFolders,
  });
  const save = useMutation({
    mutationFn: async (patch: AppFolderSettings) => {
      await queryClient.cancelQueries({ queryKey: keys.appFolders });
      const saved = await saveAppFolders(
        field.data ?? EMPTY_APP_FOLDERS_FIELD,
        patch,
      );
      queryClient.setQueryData(keys.appFolders, saved.field);
      await queryClient.invalidateQueries({
        queryKey: keys.appFolderInspection(null),
      });
      return saved;
    },
  });
  if (!takesFolders) return null;

  const pick = desktopBridge?.folder.pick;
  const readError = field.error ?? inspection.error;
  const refused = inspection.data?.refused;
  return {
    settings:
      field.data === undefined || inspection.data === undefined
        ? null
        : {
            root: inspection.data.path,
            refusal:
              refused === undefined
                ? null
                : wording.importProject.appFolderRefusal(
                    refused,
                    inspection.data.found,
                  ),
            isolation:
              (save.isPending ? save.variables.isolation : undefined) ??
              defaultIsolation(field.data),
          },
    fault: readError === null ? null : humanFault(readError, text.readFailed),
    onRetryRead: () => {
      void field.refetch();
      void inspection.refetch();
    },
    saving: save.isPending,
    saveError: saveFault(save.error, save.data?.conflict),
    onChooseRoot:
      pick === undefined
        ? null
        : () =>
            void (async () => {
              const root = await pick();
              if (root !== undefined) save.mutate({ root });
            })(),
    onChangeIsolation: (isolation) => save.mutate({ isolation }),
  };
}
