import { type } from "arktype";
import { withWriting } from "@corbits-builder/plugin-ui/comments";
import {
  DesignOverrides,
  DesignSliders,
  type InspirationCard,
} from "./aesthetic/schema.ts";
import { inspirationKey, PROSE_KINDS, scorecard } from "./aesthetic/traits.ts";

const INSPIRATION_SOURCE: Record<InspirationCard["source"], string> = {
  inspiration: "Inspiration",
  objected: "Objected",
  said: "Said",
};

const LEAD =
  "The person's answers on the look, which this mockup follows: each slider where they left it, and what its cards ask beyond tokens.css.";

const quoted = (words: string) => JSON.stringify(words);

/** What the person said on the guided path that no token carries; nothing off that path. */
export function lookAnswers(
  sliders: unknown,
  overrides: unknown,
): string | undefined {
  const saved = DesignSliders(sliders);
  const added = DesignOverrides(overrides);
  if (saved instanceof type.errors || added instanceof type.errors)
    return undefined;
  // The tokens in use are still those of the set before these sliders.
  if (saved.unfinished) return undefined;
  const titles = new Map<string, string>();
  const lines = [LEAD];
  for (const section of scorecard(saved.values, added.cardOverrides)) {
    const asks: string[] = [];
    for (const card of section.cards) {
      titles.set(card.key, card.title);
      // The other kinds set tokens the stylesheet already holds, so naming them too would give the
      // designer two sources that can disagree.
      if (!PROSE_KINDS.has(card.look.kind) && !card.customized) continue;
      let ask = `${card.title} (${card.not})`;
      if (card.sample !== undefined)
        ask = `${ask}, for example ${quoted(card.sample)}`;
      asks.push(ask);
    }
    lines.push(
      `- ${section.lead} over ${section.other}, ${section.strength}: ${asks.join("; ")}`,
    );
  }
  if (added.inspiration.length > 0)
    lines.push("Also, what they showed or told Builder:");
  for (const card of added.inspiration) {
    titles.set(inspirationKey(card), card.title);
    let detail = `${INSPIRATION_SOURCE[card.source]}: ${card.title}`;
    if (card.from !== undefined) detail = `${detail} (${card.from})`;
    if ("quote" in card) detail = `${detail}: ${quoted(card.quote)}`;
    if (card.source === "inspiration" && card.materialNames !== undefined)
      detail = `${detail} [materials: ${card.materialNames.join(", ")}]`;
    lines.push(`- ${detail}`);
  }
  if (saved.notes !== undefined)
    lines.push(`Their words beside the sliders: ${quoted(saved.notes)}`);
  if (added.notes !== undefined)
    lines.push(`Their words on the cards: ${quoted(added.notes)}`);
  const comments = withWriting(added.comments);
  if (comments.length > 0) lines.push("Their comments on the cards:");
  for (const { target, label, text } of comments) {
    const card = titles.get(target) ?? label;
    lines.push(`- On ${quoted(card)}: ${quoted(text)}`);
  }
  return lines.join("\n");
}
