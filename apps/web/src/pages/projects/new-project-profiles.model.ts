import type { PromptInputModelOption } from "@corbits/react-ui";
import type {
  CustomProfile,
  ModelCatalog,
  ModelChoice,
} from "@corbits-builder/schemas/models";
import { wording } from "../../config.ts";
import { useModelChoiceField } from "../../queries/model-choice.ts";
import { available, useModelCatalog } from "../model-catalog.ts";

const copy = wording.profiles;
const NO_OPTIONS: readonly PromptInputModelOption[] = [];

type Shipped = ModelCatalog["profiles"][number];

function modelDetail(
  catalog: ModelCatalog,
  profile: Shipped | CustomProfile,
): string | undefined {
  const binding = profile.tiers.high;
  const provider = catalog.providers.find(
    (entry) => entry.id === binding.provider,
  );
  const model = provider?.models.find((entry) => entry.id === binding.model);
  if (model !== undefined) return model.label ?? model.id;
  if (binding.model !== "") return binding.model;
  return "hint" in profile ? undefined : copy.yours;
}

function option(
  catalog: ModelCatalog,
  profile: Shipped | CustomProfile,
): PromptInputModelOption {
  const provider = profile.tiers.high.provider;
  const group = catalog.providers.find((entry) => entry.id === provider)?.label;
  const detail = modelDetail(catalog, profile);
  return {
    id: profile.id,
    name: profile.label,
    ...(detail === undefined ? {} : { detail }),
    ...(group === undefined ? {} : { group }),
  };
}

function profileOptions(
  catalog: ModelCatalog,
  choice: ModelChoice | null,
): PromptInputModelOption[] {
  const options: PromptInputModelOption[] = [];
  for (const profile of catalog.profiles) {
    if (profile.available) options.push(option(catalog, profile));
  }
  if (choice?.custom !== undefined) {
    for (const profile of choice.custom) {
      if (available(catalog, profile.tiers))
        options.push(option(catalog, profile));
    }
  }
  return options;
}

export function useNewProjectProfiles(): {
  options: readonly PromptInputModelOption[];
  preferred: string | undefined;
} {
  const catalog = useModelCatalog().data;
  const choiceField = useModelChoiceField().data;
  if (catalog === undefined || choiceField === undefined) {
    return { options: NO_OPTIONS, preferred: undefined };
  }
  const choice = choiceField.value;
  const options = profileOptions(catalog, choice);
  const active = choice?.profile ?? catalog.automaticProfile;
  const matched = options.find((entry) => entry.id === active);
  return {
    options,
    preferred: matched?.id ?? options[0]?.id,
  };
}
