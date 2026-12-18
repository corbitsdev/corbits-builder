import { fields } from "@corbits-builder/plugin-host/search/fields";
import { triggers } from "@corbits-builder/plugin-host/search/triggers";
import { words } from "@corbits-builder/plugin-host/search/words";
import { isTurnedOff } from "@corbits-builder/plugin-host/settings";
import { pluginHint } from "@corbits-builder/plugin-host/text";
import type { ResolvedPluginSettings } from "@corbits-builder/schemas/plugin-settings";
import type { PluginHint } from "../environment.ts";
import { SCREENS, WITH_SCREENS } from "./catalog.ts";

// The least score a plugin needs to be hinted. One trigger word is all triggers can score. For fields,
// a word found in the handle, when, examples and summary ("font") scores 10, while common words
// alone ("I want to confront this problem") reach 9.
const TRIGGERS_HINT_LEAST = 1;
const FIELDS_HINT_LEAST = 10;
const HINT_SEARCHES = {
  triggers: { search: triggers, least: TRIGGERS_HINT_LEAST },
  fields: { search: fields, least: FIELDS_HINT_LEAST },
};
const MAX_HINTED = 3;

// The message with a note on screens its words suggest, leaving out plugins the person turned off.
export function withPluginHint(
  hint: PluginHint,
  message: string,
  settings: ResolvedPluginSettings,
): string {
  if (hint === "off") return message;
  const { search: hintSearch, least } = HINT_SEARCHES[hint];
  const asked = words(message);
  const hinted = hintSearch(message, WITH_SCREENS)
    .filter(({ handle }) => !isTurnedOff(settings, handle))
    .filter(({ score }) => score >= least)
    .slice(0, MAX_HINTED)
    .flatMap(({ handle }) =>
      SCREENS.filter(
        ({ plugin, when }) =>
          plugin === handle && [...words(when)].some((word) => asked.has(word)),
      ),
    );
  if (hinted.length === 0) return message;
  return message + pluginHint(hinted);
}
