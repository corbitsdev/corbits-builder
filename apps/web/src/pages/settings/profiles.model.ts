import { useState } from "react";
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
import { useModelChoiceField } from "../../queries/model-choice.ts";
import { productClient } from "../../api/transport.ts";
import { workspaceTenantId } from "../../api/auth.ts";
import { message, useModelCatalog } from "../model-catalog.ts";
import type {
  EditorTier,
  ProfileEditorProps,
  ProfilesViewProps,
  TierBinding,
} from "./profiles.view.tsx";

const copy = wording.profiles;
const NO_CUSTOM_PROFILES: CustomProfile[] = [];

type Draft = {
  label: string;
  tiers: Partial<Record<Tier, Partial<RoleBinding>>>;
};

type Editing = { mode: "new" } | { mode: "edit"; profile: CustomProfile };

type Editor = { editing: Editing; draft: Draft; makeDefault: boolean };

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
  return entry.connections.some(
    (connection) =>
      connection.status === "connected" ||
      // A custom endpoint is never probed on read, so its key being set is what is known.
      (connection.status === undefined && connection.credentialSet),
  );
}

export function available(catalog: ModelCatalog, tiers: Tiers): boolean {
  return Object.values(tiers).every((binding) =>
    connected(catalog, binding.provider),
  );
}

export function editorProviders(catalog: ModelCatalog, current?: string) {
  return catalog.providers.filter(
    (entry) => connected(catalog, entry.id) || entry.id === current,
  );
}

function complete(draft: Draft, tiers: readonly Tier[]): Tiers | null {
  const done: Partial<Record<Tier, RoleBinding>> = {};
  for (const tier of tiers) {
    const binding = draft.tiers[tier];
    if (binding === undefined) return null;
    const { provider, model, effort } = binding;
    if (!provider || !model || !effort) return null;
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
    const effort = catalog.efforts.find((entry) => entry.id === binding.effort);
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
      effort: effort?.label ?? binding.effort,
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
    };
  });
}

export function useProfiles(): ProfilesViewProps {
  const catalog = useModelCatalog();
  const choiceQuery = useModelChoiceField();
  const queryClient = useQueryClient();
  const [saveError, setSaveError] = useState<string | null>(null);
  const [editor, setEditor] = useState<Editor | null>(null);
  const [busy, setBusy] = useState(false);

  const data = catalog.data;
  const field = choiceQuery.data;
  let choiceFault = saveError;
  if (choiceFault === null && choiceQuery.error) {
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

  const save = async (nextChoice: ModelChoice) => {
    try {
      const receipt = await productClient().savePersonalSettings(
        await workspaceTenantId(),
        {
          command: "save_settings",
          idempotencyKey: crypto.randomUUID(),
          fields: { models: { value: nextChoice, baseVersion: field.version } },
        },
      );
      const savedField = receipt.record.fields.models ?? field;
      queryClient.setQueryData(keys.modelChoice, savedField);
      if (receipt.conflicts.length > 0) {
        setSaveError(wording.message.stepFailed);
        return false;
      }
      setSaveError(null);
      return true;
    } catch (cause) {
      setSaveError(message(cause));
      return false;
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
    const { editing, draft, makeDefault } = open;
    const setDraft = (next: Draft) => setEditor({ ...open, draft: next });
    const setTier = (tier: Tier, binding: Partial<RoleBinding>) =>
      setDraft({ ...draft, tiers: { ...draft.tiers, [tier]: binding } });
    const filled = complete(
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
        list = custom.map((entry) => {
          if (entry.id === profile.id) return profile;
          return entry;
        });
      } else {
        list = [...custom, profile];
      }
      let profileId = field.value?.profile;
      if (replacing !== null && makeDefault) {
        profileId = profile.id;
      } else if (editing.mode === "new") {
        profileId = active?.id ?? field.value?.profile;
      }
      setBusy(true);
      try {
        if (await save(buildChoice(profileId, list))) setEditor(null);
      } finally {
        setBusy(false);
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
        const effort = draft.tiers[tier]?.effort;
        const next: Partial<RoleBinding> = { provider };
        if (effort !== undefined) next.effort = effort;
        if (model !== undefined) next.model = model;
        setTier(tier, next);
      },
      onModelChange: (tier, model) =>
        setTier(tier, { ...draft.tiers[tier], model }),
      onEffortChange: (tier, effort) => {
        const parsed = Effort(effort);
        if (parsed instanceof type.errors) return;
        setTier(tier, { ...draft.tiers[tier], effort: parsed });
      },
      efforts: data.efforts,
      replacing,
      makeDefault,
      onMakeDefaultChange: (on) => setEditor({ ...open, makeDefault: on }),
      saving: busy,
      canSave: ready,
      onSave: () => void saveProfile(),
      onCancel: () => setEditor(null),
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
      onNew: () =>
        setEditor({
          editing: { mode: "new" },
          draft: { label: "", tiers: {} },
          makeDefault: false,
        }),
      onEdit: (profileId) => {
        const profile = custom.find((entry) => entry.id === profileId);
        if (profile === undefined) return;
        setEditor({
          editing: { mode: "edit", profile },
          draft: { label: profile.label, tiers: profile.tiers },
          makeDefault: false,
        });
      },
      onDelete: (profileId) => {
        const rest = custom.filter((entry) => entry.id !== profileId);
        let nextProfile = active?.id;
        if (profileId === active?.id) nextProfile = undefined;
        void save(buildChoice(nextProfile, rest));
      },
      onUse: (profileId) => void save(buildChoice(profileId, custom)),
    },
    editor: openEditor,
  };
}
