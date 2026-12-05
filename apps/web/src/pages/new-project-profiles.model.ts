import type { PromptInputModelOption } from "@corbits/react-ui";
import type {
  CustomProfile,
  ModelCatalog,
  ModelChoice,
} from "@corbits-builder/schemas/models";
import { wording } from "../config.ts";
import { useModelChoiceField } from "../queries/model-choice.ts";
import { available } from "./settings/profiles.model.ts";
import { useModelCatalog } from "./model-catalog.ts";

const copy = wording.profiles;
const NO_OPTIONS: readonly PromptInputModelOption[] = [];

type Shipped = ModelCatalog["profiles"][number];

function option(
  catalog: ModelCatalog,
  profile: Shipped | CustomProfile,
): PromptInputModelOption {
  const provider = profile.tiers.medium.provider;
  const group = catalog.providers.find((entry) => entry.id === provider)?.label;
  let detail: string | undefined = copy.yours;
  if ("hint" in profile) detail = profile.hint;
  if (group !== undefined) {
    return { id: profile.id, name: profile.label, detail, group };
  }
  return { id: profile.id, name: profile.label, detail };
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
