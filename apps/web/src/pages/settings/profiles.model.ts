import { useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { type } from "arktype";
import {
  Effort,
  Tiers,
  type CustomProfile,
  type ModelCatalog,
  type ModelChoice,
  type RoleBinding,
  type Tier,
} from "@corbits-builder/schemas/models";
import { wording } from "../../config.ts";
import { keys } from "../../queries/keys.ts";
import {
  useModelChoiceField,
  type ModelChoiceField,
} from "../../queries/model-choice.ts";
import { productClient } from "../../api/transport.ts";
import { workspaceTenantId } from "../../api/auth.ts";
import {
  isConnectionReady,
  message,
  useModelCatalog,
} from "../model-catalog.ts";
import type {
  EditorTier,
  ProfileEditorProps,
  ProfilesViewProps,
  TierBinding,
} from "./profiles.view.tsx";

const copy = wording.profiles;
const DEFAULT_STRIPPED_EFFORT: Effort = "medium";
const NO_CUSTOM_PROFILES: CustomProfile[] = [];

type Draft = {
  label: string;
  tiers: Partial<Record<Tier, Partial<RoleBinding>>>;
};

type Editing = { mode: "new" } | { mode: "edit"; profile: CustomProfile };

type Editor = {
  editing: Editing;
  draft: Draft;
  makeDefault: boolean;
  // Captured when opening so a background refetch cannot overwrite another tab's edit.
  baseVersion: number;
};

type Profile = {
  id: string;
  label: string;
  hint?: string;
  tiers: Tiers;
  custom: boolean;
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

export function editorProviders(catalog: ModelCatalog, current?: string) {
  return catalog.providers.filter(
    (entry) => connected(catalog, entry.id) || entry.id === current,
  );
}

function modelEfforts(
  catalog: ModelCatalog,
  providerId: string | undefined,
  modelId: string | undefined,
): readonly Effort[] {
  if (providerId === undefined || modelId === undefined) {
    return catalog.efforts.map((entry) => entry.id);
  }
  const provider = catalog.providers.find((entry) => entry.id === providerId);
  const model = provider?.models.find((entry) => entry.id === modelId);
  if (model?.efforts !== undefined) return model.efforts;
  return catalog.efforts.map((entry) => entry.id);
}

function fitEffort(
  catalog: ModelCatalog,
  provider: string | undefined,
  model: string | undefined,
  current: Effort | undefined,
): Effort | undefined {
  const supported = modelEfforts(catalog, provider, model);
  if (supported.length === 0) return undefined;
  if (current !== undefined && supported.includes(current)) return current;
  return supported[0];
}

function nextActiveProfileId(
  mode: Editing["mode"],
  activeId: string | undefined,
  savedProfileId: string | undefined,
  profileId: string,
  makeDefault: boolean,
): string | undefined {
  if (mode === "edit") return savedProfileId;
  if (activeId === undefined) return profileId;
  if (makeDefault) return profileId;
  return activeId;
}

function completeProfile(
  catalog: ModelCatalog,
  draft: Draft,
  tiers: readonly Tier[],
): Tiers | null {
  const done: Partial<Record<Tier, RoleBinding>> = {};
  for (const tier of tiers) {
    const binding = draft.tiers[tier];
    if (binding === undefined) return null;
    const { provider, model } = binding;
    if (!provider || !model) return null;
    const supported = modelEfforts(catalog, provider, model);
    let effort = binding.effort;
    if (supported.length === 0) {
      effort = DEFAULT_STRIPPED_EFFORT;
    } else if (effort === undefined || !supported.includes(effort)) {
      return null;
    }
    done[tier] = { provider, model, effort };
  }
  const parsed = Tiers(done);
  if (parsed instanceof type.errors) return null;
  return parsed;
}

function buildChoice(
  profile: string | undefined,
  list: CustomProfile[],
): ModelChoice {
  const next: ModelChoice = {};
  if (profile !== undefined) next.profile = profile;
  if (list.length > 0) next.custom = list;
  return next;
}

async function isSameWorkspaceTenant(tenantId: string): Promise<boolean> {
  try {
    return (await workspaceTenantId()) === tenantId;
  } catch {
    return false;
  }
}

export function tierBindings(
  catalog: ModelCatalog,
  tiers: Tiers,
): TierBinding[] {
  return catalog.tiers.map((tier) => {
    const binding = tiers[tier.id];
    const provider = catalog.providers.find(
      (entry) => entry.id === binding.provider,
    );
    const model = provider?.models.find((entry) => entry.id === binding.model);
    const supported = modelEfforts(catalog, binding.provider, binding.model);
    let effortLabel: string | null = null;
    if (supported.length > 0) {
      const effort = catalog.efforts.find(
        (entry) => entry.id === binding.effort,
      );
      effortLabel = effort?.label ?? binding.effort;
    }
    const roles = catalog.roles.filter((role) => role.tier === tier.id);
    let providerLabel: string | null = null;
    if (catalog.providers.length > 1) {
      providerLabel = provider?.label ?? binding.provider;
    }
    return {
      id: tier.id,
      label: tier.label,
      roles: roles.map((role) => role.label),
      model: model?.label ?? binding.model,
      provider: providerLabel,
      effort: effortLabel,
    };
  });
}

function editorTiers(catalog: ModelCatalog, draft: Draft): EditorTier[] {
  return catalog.tiers.map((tier) => {
    const binding = draft.tiers[tier.id];
    const provider = catalog.providers.find(
      (entry) => entry.id === binding?.provider,
    );
    let models: { id: string; label: string }[] | null = null;
    if (provider !== undefined) {
      models = provider.models.map((model) => ({
        id: model.id,
        label: model.label ?? model.id,
      }));
    }
    const supported = modelEfforts(catalog, binding?.provider, binding?.model);
    const efforts = catalog.efforts.filter((entry) =>
      supported.includes(entry.id),
    );
    return {
      id: tier.id,
      label: tier.label,
      provider: binding?.provider,
      providers: editorProviders(catalog, binding?.provider).map((entry) => ({
        id: entry.id,
        label: entry.label,
        connected: connected(catalog, entry.id),
      })),
      model: binding?.model,
      models,
      effort: binding?.effort,
      efforts,
    };
  });
}

// A new project keeps the bindings it started with, so changing profiles here never alters a running project.
export function useProfiles(): ProfilesViewProps {
  const catalog = useModelCatalog();
  const choiceQuery = useModelChoiceField();
  const queryClient = useQueryClient();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [busy, setBusy] = useState(false);
  const savingRef = useRef(false);

  const data = catalog.data;
  const field = choiceQuery.data;
  let choiceFault: string | null = null;
  if (editor === null && saveError !== null) {
    choiceFault = saveError;
  } else if (choiceQuery.error) {
    choiceFault = message(choiceQuery.error);
  }
  if (!data || !field) {
    let profilesFault: string | null = null;
    if (catalog.error) profilesFault = message(catalog.error);
    return {
      profilesFault,
      choiceFault,
      list: null,
      editor: null,
    };
  }

  const save = async (
    nextChoice: ModelChoice,
    baseVersion = field.version,
  ): Promise<{ ok: true } | { ok: false; version?: number }> => {
    if (savingRef.current) return { ok: false };
    savingRef.current = true;
    setBusy(true);
    try {
      const tenantId = await workspaceTenantId();
      const receipt = await productClient().savePersonalSettings(tenantId, {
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
            (current) => {
              if (
                current !== undefined &&
                current.version > savedField.version
              ) {
                return current;
              }
              return savedField;
            },
          );
        }
      }
      if (receipt.conflicts.length > 0) {
        setSaveError(wording.message.stepFailed);
        const version = savedField?.version;
        if (version !== undefined) return { ok: false, version };
        return { ok: false };
      }
      setSaveError(null);
      return { ok: true };
    } catch (cause) {
      setSaveError(message(cause));
      return { ok: false };
    } finally {
      savingRef.current = false;
      setBusy(false);
    }
  };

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

  const editorProps = (open: Editor): ProfileEditorProps => {
    const { editing, draft, makeDefault, baseVersion } = open;
    const setDraft = (next: Draft) => setEditor({ ...open, draft: next });
    const setTier = (tier: Tier, binding: Partial<RoleBinding>) =>
      setDraft({ ...draft, tiers: { ...draft.tiers, [tier]: binding } });
    const filled = completeProfile(
      data,
      draft,
      data.tiers.map((tier) => tier.id),
    );
    const ready =
      filled !== null &&
      draft.label.trim().length > 0 &&
      available(data, filled);
    let replacing: string | null = null;
    if (editing.mode === "new" && active !== undefined) {
      replacing = active.label;
    }

    const saveProfile = async () => {
      if (!ready || busy || filled === null) return;
      let id = `custom_${crypto.randomUUID().replaceAll("-", "").slice(0, 12)}`;
      if (editing.mode === "edit") id = editing.profile.id;
      const profile: CustomProfile = {
        id,
        label: draft.label.trim(),
        tiers: filled,
      };
      let list: CustomProfile[];
      if (editing.mode === "edit") {
        if (!custom.some((entry) => entry.id === profile.id)) {
          setSaveError(copy.removedElsewhere);
          return;
        }
        list = custom.map((entry) => {
          if (entry.id === profile.id) return profile;
          return entry;
        });
      } else {
        list = [...custom, profile];
      }
      const profileId = nextActiveProfileId(
        editing.mode,
        active?.id,
        field.value?.profile,
        profile.id,
        makeDefault,
      );
      const outcome = await save(buildChoice(profileId, list), baseVersion);
      if (outcome.ok) {
        setEditor(null);
      } else if (outcome.version !== undefined) {
        const nextVersion = outcome.version;
        setEditor((current) => {
          if (current === null) return null;
          return { ...current, baseVersion: nextVersion };
        });
      }
    };

    return {
      mode: editing.mode,
      startFrom: profiles
        .filter((profile) => available(data, profile.tiers))
        .map(({ id, label }) => ({ id, label })),
      onStartFrom: (profileId) => {
        const source = profiles.find((entry) => entry.id === profileId);
        if (source === undefined) {
          setDraft({ label: draft.label, tiers: {} });
          return;
        }
        setDraft({
          label: copy.copyName(source.label),
          tiers: source.tiers,
        });
      },
      name: draft.label,
      onNameChange: (label) => setDraft({ ...draft, label }),
      tiers: editorTiers(data, draft),
      onProviderChange: (tier, provider) => {
        const model = data.providers.find((entry) => entry.id === provider)
          ?.models[0]?.id;
        const effort = fitEffort(
          data,
          provider,
          model,
          draft.tiers[tier]?.effort,
        );
        const next: Partial<RoleBinding> = { provider };
        if (effort !== undefined) next.effort = effort;
        if (model !== undefined) next.model = model;
        setTier(tier, next);
      },
      onModelChange: (tier, model) => {
        const current = draft.tiers[tier];
        const effort = fitEffort(
          data,
          current?.provider,
          model,
          current?.effort,
        );
        const next: Partial<RoleBinding> = { ...current, model };
        if (effort === undefined) delete next.effort;
        else next.effort = effort;
        setTier(tier, next);
      },
      onEffortChange: (tier, effort) => {
        const parsed = Effort(effort);
        if (parsed instanceof type.errors) return;
        setTier(tier, { ...draft.tiers[tier], effort: parsed });
      },
      replacing,
      makeDefault,
      onMakeDefaultChange: (on) => setEditor({ ...open, makeDefault: on }),
      saving: busy,
      error: saveError,
      canSave: ready,
      onSave: () => void saveProfile(),
      onCancel: () => {
        setSaveError(null);
        setEditor(null);
      },
    };
  };

  let notice: string | null = null;
  if (!active && data.unresolved) notice = data.unresolved.message;

  let openEditor: ProfileEditorProps | null = null;
  if (editor !== null) openEditor = editorProps(editor);

  return {
    profilesFault: null,
    choiceFault,
    list: {
      profiles: profiles.map((profile) => ({
        id: profile.id,
        label: profile.label,
        hint: profile.hint,
        own: profile.custom,
        active: profile.id === active?.id,
        runnable: available(data, profile.tiers),
        tiers: tierBindings(data, profile.tiers),
      })),
      notice,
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
        const tiers: Partial<Record<Tier, Partial<RoleBinding>>> = {};
        for (const tier of data.tiers) {
          const binding = profile.tiers[tier.id];
          const provider = data.providers.find(
            (entry) => entry.id === binding.provider,
          );
          const hasModel =
            provider?.models.some((entry) => entry.id === binding.model) ??
            false;
          let model: string | undefined = binding.model;
          if (provider !== undefined && !hasModel) {
            model = undefined;
          }
          const effort = fitEffort(
            data,
            binding.provider,
            model,
            binding.effort,
          );
          const entry: Partial<RoleBinding> = { provider: binding.provider };
          if (model !== undefined) entry.model = model;
          if (effort !== undefined) entry.effort = effort;
          tiers[tier.id] = entry;
        }
        setSaveError(null);
        setEditor({
          editing: { mode: "edit", profile },
          draft: { label: profile.label, tiers },
          makeDefault: false,
          baseVersion: field.version,
        });
      },
      onDelete: (profileId) => {
        if (busy) return;
        const rest = custom.filter((entry) => entry.id !== profileId);
        let nextProfile = active?.id;
        if (profileId === active?.id) nextProfile = undefined;
        void save(buildChoice(nextProfile, rest));
      },
      onUse: (profileId) => {
        if (busy) return;
        void save(buildChoice(profileId, custom));
      },
    },
    editor: openEditor,
  };
}
