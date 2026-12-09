import type { Json } from "@corbits-builder/plugin";
import {
  fromTokenFile,
  type Look,
} from "@corbits-builder/schemas/theme-tokens";
import berryTartTokens from "../../tokens/berry-tart.tokens.json";
import cleanCounterTokens from "../../tokens/clean-counter.tokens.json";
import cornerBakeryTokens from "../../tokens/corner-bakery.tokens.json";
import earlyShiftTokens from "../../tokens/early-shift.tokens.json";
import flourAndInkTokens from "../../tokens/flour-and-ink.tokens.json";
import marketStallTokens from "../../tokens/market-stall.tokens.json";

export type QuickDesign = {
  readonly id: string;
  readonly name: string;
  /** Its W3C Design Tokens file, as a project keeps the design taken. */
  readonly tokens: Json;
  readonly look: Look;
};

function quickDesign(id: string, name: string, tokens: Json): QuickDesign {
  return { id, name, tokens, look: fromTokenFile(tokens) };
}

/** The quick designs in the order the design application shows them. */
export const quickDesigns: readonly QuickDesign[] = [
  quickDesign("corner-bakery", "Corner bakery", cornerBakeryTokens),
  quickDesign("clean-counter", "Clean counter", cleanCounterTokens),
  quickDesign("market-stall", "Market stall", marketStallTokens),
  quickDesign("early-shift", "Early shift", earlyShiftTokens),
  quickDesign("berry-tart", "Berry tart", berryTartTokens),
  quickDesign("flour-and-ink", "Flour and ink", flourAndInkTokens),
];

export function quickDesignById(id: string): QuickDesign | undefined {
  return quickDesigns.find((design) => design.id === id);
}
