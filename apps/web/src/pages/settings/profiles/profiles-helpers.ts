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
import { wording } from "../../../config.ts";
import { workspaceTenantId } from "../../../api/auth.ts";
import { available, connected } from "../../model-catalog.ts";

/** What one tier of a profile runs, by name. */
export type TierBinding = {
  id: Tier;
  label: string;
  /** The roles that run on this tier. */
  roles: readonly string[];
  model: string;
  /** Null where only one provider exists, so naming it says nothing. */
  provider: string | null;
  /** Null when the bound model accepts no effort levels. */
  effort: string | null;
};

export type ProfileRow = {
  id: string;
  label: string;
  /** What a shipped profile is for; the person's own have none. */
  hint: string | undefined;
  /** The person made it, so they can edit and delete it. */
  own: boolean;
  /** New projects start on it. */
  active: boolean;
  /** Its providers are connected, so a project can start on it. */
  runnable: boolean;
  tiers: readonly TierBinding[];
};

/** One tier in the editor: what is chosen, and what can be. Nothing chosen is "". */
export type EditorTier = {
  id: Tier;
  label: string;
  /** Undefined until one is chosen, as are the model and effort. */
  provider: string | undefined;
  providers: readonly { id: string; label: string; connected: boolean }[];
  model: string | undefined;
  /** The chosen provider's models; null until a provider is chosen. */
  models: readonly { id: string; label: string }[] | null;
  effort: string | undefined;
  /** Supported efforts for the selected model; empty hides the effort picker. */
  efforts: readonly { id: string; label: string }[];
};

export type ProfileEditorProps = {
  /** A new profile, or one of the person's own being changed. */
  mode: "new" | "edit";
  /** The profiles a new one can start as a copy of. */
  startFrom: readonly { id: string; label: string }[];
  /** Copies that profile into the editor; "" starts blank. */
  onStartFrom: (profileId: string) => void;
  name: string;
  onNameChange: (name: string) => void;
  tiers: readonly EditorTier[];
  onProviderChange: (tier: Tier, provider: string) => void;
  onModelChange: (tier: Tier, model: string) => void;
  onEffortChange: (tier: Tier, effort: string) => void;
  /** Label of the current default, when a new profile can replace it. */
  replacing: string | null;
  makeDefault: boolean;
  onMakeDefaultChange: (makeDefault: boolean) => void;
  saving: boolean;
  /** Why saving this profile failed; shown inside the open dialog. */
  error: string | null;
  /** Every tier is filled in on a connected provider and the profile has a name. */
  canSave: boolean;
  onSave: () => void;
  onCancel: () => void;
};

export type ProfilesViewProps = {
  /** Why the profiles could not be read. */
  profilesFault: string | null;
  /** Why the person's choice of profile could not be read or saved. */
  choiceFault: string | null;
  /** The profiles and what can be done with them; null until they have been read. */
  list: {
    profiles: readonly ProfileRow[];
    /** Why no profile is active, when the person has to pick one. */
    notice: string | null;
    /** A change of profile is on its way to the server; the row actions wait. */
    busy: boolean;
    onNew: () => void;
    onEdit: (profileId: string) => void;
    onDelete: (profileId: string) => void;
    onUse: (profileId: string) => void;
  } | null;
  /** The dialog that makes or changes a profile; null while it is closed. */
  editor: ProfileEditorProps | null;
};

const copy = wording.profiles;
const DEFAULT_STRIPPED_EFFORT: Effort = "medium";
export const NO_CUSTOM_PROFILES: CustomProfile[] = [];

export type Draft = {
  label: string;
  tiers: Partial<Record<Tier, Partial<RoleBinding>>>;
};

export type Editing =
  | { mode: "new" }
  | { mode: "edit"; profile: CustomProfile };

export type Editor = {
  editing: Editing;
  draft: Draft;
  makeDefault: boolean;
  // Captured when opening so a background refetch cannot overwrite another tab's edit.
  baseVersion: number;
};

export type Profile = {
  id: string;
  label: string;
  hint?: string;
  tiers: Tiers;
  custom: boolean;
};

export { available, connected };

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
  if (provider?.kind === "custom") return [];
  return catalog.efforts.map((entry) => entry.id);
}

export function fitEffort(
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

export function nextActiveProfileId(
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

export function completeProfile(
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

export function buildChoice(
  profile: string | undefined,
  list: CustomProfile[],
): ModelChoice {
  const next: ModelChoice = {};
  if (profile !== undefined) next.profile = profile;
  if (list.length > 0) next.custom = list;
  return next;
}

export async function isSameWorkspaceTenant(
  tenantId: string,
): Promise<boolean> {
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
    const effortLabel =
      supported.length > 0
        ? (catalog.efforts.find((entry) => entry.id === binding.effort)
            ?.label ?? binding.effort)
        : null;
    const roles = catalog.roles.filter((role) => role.tier === tier.id);
    const providerLabel =
      catalog.providers.length > 1
        ? (provider?.label ?? binding.provider)
        : null;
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

export function editorTiers(catalog: ModelCatalog, draft: Draft): EditorTier[] {
  return catalog.tiers.map((tier) => {
    const binding = draft.tiers[tier.id];
    const provider = catalog.providers.find(
      (entry) => entry.id === binding?.provider,
    );
    const models =
      provider === undefined
        ? null
        : provider.models.map((model) => ({
            id: model.id,
            label: model.label ?? model.id,
          }));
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

/** Builds an editable draft from an existing custom profile, clearing removed models/efforts. */
export function draftFromProfile(
  catalog: ModelCatalog,
  profile: CustomProfile,
): Draft {
  const tiers: Partial<Record<Tier, Partial<RoleBinding>>> = {};
  for (const tier of catalog.tiers) {
    const binding = profile.tiers[tier.id];
    const provider = catalog.providers.find(
      (entry) => entry.id === binding.provider,
    );
    const hasModel =
      provider?.models.some((entry) => entry.id === binding.model) ?? false;
    const model =
      provider !== undefined && !hasModel ? undefined : binding.model;
    const effort = fitEffort(catalog, binding.provider, model, binding.effort);
    const entry: Partial<RoleBinding> = { provider: binding.provider };
    if (model !== undefined) entry.model = model;
    if (effort !== undefined) entry.effort = effort;
    tiers[tier.id] = entry;
  }
  return { label: profile.label, tiers };
}

export function buildTierChangeHandlers(
  data: ModelCatalog,
  draft: Draft,
  setTier: (tier: Tier, binding: Partial<RoleBinding>) => void,
) {
  return {
    onProviderChange: (tier: Tier, provider: string) => {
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
    onModelChange: (tier: Tier, model: string) => {
      const current = draft.tiers[tier];
      const effort = fitEffort(data, current?.provider, model, current?.effort);
      const next: Partial<RoleBinding> = { ...current, model };
      if (effort === undefined) delete next.effort;
      else next.effort = effort;
      setTier(tier, next);
    },
    onEffortChange: (tier: Tier, effort: string) => {
      const parsed = Effort(effort);
      if (parsed instanceof type.errors) return;
      setTier(tier, { ...draft.tiers[tier], effort: parsed });
    },
  };
}

export function buildProfileEditorProps(args: {
  open: Editor;
  data: ModelCatalog;
  profiles: readonly Profile[];
  active: Profile | undefined;
  busy: boolean;
  saveError: string | null;
  setEditor: (next: Editor | null) => void;
  setSaveError: (error: string | null) => void;
  onSaveProfile: (filled: Tiers) => void;
}): ProfileEditorProps {
  const {
    open,
    data,
    profiles,
    active,
    busy,
    saveError,
    setEditor,
    setSaveError,
    onSaveProfile,
  } = args;
  const { editing, draft, makeDefault } = open;
  const setDraft = (next: Draft) => setEditor({ ...open, draft: next });
  const setTier = (tier: Tier, binding: Partial<RoleBinding>) =>
    setDraft({ ...draft, tiers: { ...draft.tiers, [tier]: binding } });
  const filled = completeProfile(
    data,
    draft,
    data.tiers.map((tier) => tier.id),
  );
  const ready =
    filled !== null && draft.label.trim().length > 0 && available(data, filled);
  const replacing =
    editing.mode === "new" && active !== undefined ? active.label : null;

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
      setDraft({ label: copy.copyName(source.label), tiers: source.tiers });
    },
    name: draft.label,
    onNameChange: (label) => setDraft({ ...draft, label }),
    tiers: editorTiers(data, draft),
    ...buildTierChangeHandlers(data, draft, setTier),
    replacing,
    makeDefault,
    onMakeDefaultChange: (on) => setEditor({ ...open, makeDefault: on }),
    saving: busy,
    error: saveError,
    canSave: ready,
    onSave: () => {
      if (ready && !busy && filled !== null) onSaveProfile(filled);
    },
    onCancel: () => {
      setSaveError(null);
      setEditor(null);
    },
  };
}
