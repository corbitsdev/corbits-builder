import {
  designNotesOf,
  fromTokenFile,
  ThemeTokenFile,
  type DesignNotes,
  type Look,
} from "@corbits-builder/schemas/theme-tokens";
import colorFieldTokens from "../../../assets/tokens/color-field.tokens.json";
import consoleTokens from "../../../assets/tokens/console.tokens.json";
import editorialTokens from "../../../assets/tokens/editorial.tokens.json";
import glassTokens from "../../../assets/tokens/glass.tokens.json";
import pastelTokens from "../../../assets/tokens/pastel.tokens.json";
import quietTokens from "../../../assets/tokens/quiet.tokens.json";

export type QuickDesign = {
  readonly id: string;
  readonly name: string;
  readonly tokens: ThemeTokenFile;
  readonly look: Look;
  /** The scheme it is made to be seen in first, when its file states one. */
  readonly home?: DesignNotes["home"];
};

export const quickDesigns: readonly QuickDesign[] = [
  quickDesign("quiet", "Quiet", quietTokens),
  quickDesign("pastel", "Pastel", pastelTokens),
  quickDesign("glass", "Glass", glassTokens),
  quickDesign("editorial", "Editorial", editorialTokens),
  quickDesign("color-field", "Color field", colorFieldTokens),
  quickDesign("console", "Console", consoleTokens),
];

function quickDesign(id: string, name: string, raw: unknown): QuickDesign {
  const tokens = ThemeTokenFile.assert(raw);
  const look = fromTokenFile(tokens);
  const home = designNotesOf(tokens)?.home;
  if (home === undefined) return { id, name, tokens, look };
  return { id, name, tokens, look, home };
}

export function quickDesignById(id: string): QuickDesign | undefined {
  return quickDesigns.find((design) => design.id === id);
}
