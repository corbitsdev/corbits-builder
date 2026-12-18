import { useRef, useState } from "react";
import { useQueryClient, type QueryClient } from "@tanstack/react-query";
import type {
  CustomProfile,
  ModelChoice,
  Tiers,
} from "@corbits-builder/schemas/models";
import { wording } from "../../../config.ts";
import { keys } from "../../../queries/keys.ts";
import {
  useModelChoiceField,
  type ModelChoiceField,
} from "../../../queries/model-choice.ts";
import { savePersonalSettings } from "../../../api/settings.ts";
import { workspaceTenantId } from "../../../api/auth.ts";
import { message, useModelCatalog } from "../../model-catalog.ts";
import {
  available,
  buildChoice,
  buildProfileEditorProps,
  draftFromProfile,
  isSameWorkspaceTenant,
  nextActiveProfileId,
  NO_CUSTOM_PROFILES,
  tierBindings,
  type Editor,
  type Profile,
  type ProfilesViewProps,
} from "./profiles-helpers.ts";

export {
  available,
  connected,
  editorProviders,
  tierBindings,
  type EditorTier,
  type ProfileEditorProps,
  type ProfileRow,
  type ProfilesViewProps,
  type TierBinding,
} from "./profiles-helpers.ts";

const copy = wording.profiles;

type SaveOutcome =
  | { ok: true }
  | { ok: false; error: string; version?: number };

/** Persists personal model choice settings and reconciles the cached query field. */
async function persistModelChoice(
  queryClient: QueryClient,
  nextChoice: ModelChoice,
  baseVersion: number,
): Promise<SaveOutcome> {
  try {
    const tenantId = await workspaceTenantId();
    const receipt = await savePersonalSettings(tenantId, {
      command: "save_settings",
      idempotencyKey: crypto.randomUUID(),
      fields: { models: { value: nextChoice, baseVersion } },
    });
    const savedField = receipt.record.fields.models;
    if (
      savedField !== undefined &&
      (await isSameWorkspaceTenant(tenantId)) &&
      queryClient.getQueryData(keys.modelChoiceField) !== undefined
    ) {
      await queryClient.cancelQueries({ queryKey: keys.modelChoiceField });
      if (
        (await isSameWorkspaceTenant(tenantId)) &&
        queryClient.getQueryData(keys.modelChoiceField) !== undefined
      ) {
        queryClient.setQueryData<ModelChoiceField>(
          keys.modelChoiceField,
          (current) =>
            current !== undefined && current.version > savedField.version
              ? current
              : savedField,
        );
      }
    }
    if (receipt.conflicts.length > 0) {
      const version = savedField?.version;
      return version !== undefined
        ? { ok: false, error: wording.message.stepFailed, version }
        : { ok: false, error: wording.message.stepFailed };
    }
    return { ok: true };
  } catch (cause) {
    return { ok: false, error: message(cause) };
  }
}

function resolveUpdatedCustomList(
  open: Editor,
  custom: readonly CustomProfile[],
  filled: Tiers,
): { profile: CustomProfile; list: CustomProfile[] } | null {
  const id =
    open.editing.mode === "edit"
      ? open.editing.profile.id
      : `custom_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
  const profile: CustomProfile = {
    id,
    label: open.draft.label.trim(),
    tiers: filled,
  };
  if (open.editing.mode === "edit") {
    if (!custom.some((entry) => entry.id === profile.id)) return null;
    return {
      profile,
      list: custom.map((entry) => (entry.id === profile.id ? profile : entry)),
    };
  }
  return { profile, list: [...custom, profile] };
}

function useModelChoiceSaver(queryClient: QueryClient) {
  const [saveError, setSaveError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const savingRef = useRef(false);

  const save = async (nextChoice: ModelChoice, baseVersion: number) => {
    if (savingRef.current) return { ok: false as const };
    savingRef.current = true;
    setBusy(true);
    try {
      const outcome = await persistModelChoice(
        queryClient,
        nextChoice,
        baseVersion,
      );
      setSaveError(outcome.ok ? null : outcome.error);
      return outcome;
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  };

  return { saveError, setSaveError, busy, save };
}

function resolveProfileList(args: {
  data: NonNullable<ReturnType<typeof useModelCatalog>["data"]>;
  field: NonNullable<ReturnType<typeof useModelChoiceField>["data"]>;
  profiles: readonly Profile[];
  custom: CustomProfile[];
  active: Profile | undefined;
  busy: boolean;
  setSaveError: (error: string | null) => void;
  setEditor: (editor: Editor | null) => void;
  save: (nextChoice: ModelChoice, baseVersion: number) => Promise<unknown>;
}): NonNullable<ProfilesViewProps["list"]> {
  const {
    data,
    field,
    profiles,
    custom,
    active,
    busy,
    setSaveError,
    setEditor,
    save,
  } = args;
  return {
    profiles: profiles.map((profile) => ({
      id: profile.id,
      label: profile.label,
      hint: profile.hint,
      own: profile.custom,
      active: profile.id === active?.id,
      runnable: available(data, profile.tiers),
      tiers: tierBindings(data, profile.tiers),
    })),
    notice: !active && data.unresolved ? data.unresolved.message : null,
    busy,
    onNew: () => {
      setSaveError(null);
      setEditor({
        editing: { mode: "new" },
        draft: { label: "", tiers: {} },
        makeDefault: false,
        baseVersion: field.version,
      });
    },
    onEdit: (profileId) => {
      const profile = custom.find((entry) => entry.id === profileId);
      if (profile === undefined) return;
      setSaveError(null);
      setEditor({
        editing: { mode: "edit", profile },
        draft: draftFromProfile(data, profile),
        makeDefault: false,
        baseVersion: field.version,
      });
    },
    onDelete: (profileId) => {
      if (busy) return;
      const rest = custom.filter((entry) => entry.id !== profileId);
      const nextProfile = profileId === active?.id ? undefined : active?.id;
      void save(buildChoice(nextProfile, rest), field.version);
    },
    onUse: (profileId) => {
      if (busy) return;
      void save(buildChoice(profileId, custom), field.version);
    },
  };
}

async function commitEditedProfile(args: {
  open: Editor;
  filled: Tiers;
  custom: readonly CustomProfile[];
  activeId: string | undefined;
  savedProfileId: string | undefined;
  save: (
    nextChoice: ModelChoice,
    baseVersion: number,
  ) => Promise<{ ok: true } | { ok: false; version?: number }>;
  setSaveError: (error: string | null) => void;
  setEditor: React.Dispatch<React.SetStateAction<Editor | null>>;
}) {
  const updated = resolveUpdatedCustomList(args.open, args.custom, args.filled);
  if (updated === null) {
    args.setSaveError(copy.removedElsewhere);
    return;
  }
  const profileId = nextActiveProfileId(
    args.open.editing.mode,
    args.activeId,
    args.savedProfileId,
    updated.profile.id,
    args.open.makeDefault,
  );
  const outcome = await args.save(
    buildChoice(profileId, updated.list),
    args.open.baseVersion,
  );
  if (outcome.ok) args.setEditor(null);
  else if ("version" in outcome && outcome.version !== undefined) {
    const nextVersion = outcome.version;
    args.setEditor((current) =>
      current === null ? null : { ...current, baseVersion: nextVersion },
    );
  }
}

// A new project keeps the bindings it started with, so changing profiles here never alters a running project.
export function useProfiles(): ProfilesViewProps {
  const catalog = useModelCatalog();
  const choiceQuery = useModelChoiceField();
  const queryClient = useQueryClient();
  const [editor, setEditor] = useState<Editor | null>(null);
  const { saveError, setSaveError, busy, save } =
    useModelChoiceSaver(queryClient);

  const data = catalog.data;
  const field = choiceQuery.data;
  const choiceFault =
    editor === null && saveError !== null
      ? saveError
      : choiceQuery.error
        ? message(choiceQuery.error)
        : null;
  if (!data || !field) {
    return {
      profilesFault: catalog.error ? message(catalog.error) : null,
      choiceFault,
      list: null,
      editor: null,
    };
  }

  const custom = field.value?.custom ?? NO_CUSTOM_PROFILES;
  const profiles: Profile[] = [
    ...data.profiles.map((entry) => ({ ...entry, custom: false })),
    ...custom.map((entry) => ({ ...entry, custom: true })),
  ];
  const active =
    profiles.find(
      (entry) =>
        entry.id === field.value?.profile && available(data, entry.tiers),
    ) ??
    profiles.find(
      (entry) =>
        entry.id === data.automaticProfile && available(data, entry.tiers),
    );

  return {
    profilesFault: null,
    choiceFault,
    list: resolveProfileList({
      data,
      field,
      profiles,
      custom,
      active,
      busy,
      setSaveError,
      setEditor,
      save,
    }),
    editor:
      editor === null
        ? null
        : buildProfileEditorProps({
            open: editor,
            data,
            profiles,
            active,
            busy,
            saveError,
            setEditor,
            setSaveError,
            onSaveProfile: (filled) =>
              void commitEditedProfile({
                open: editor,
                filled,
                custom,
                activeId: active?.id,
                savedProfileId: field.value?.profile,
                save,
                setSaveError,
                setEditor,
              }),
          }),
  };
}
