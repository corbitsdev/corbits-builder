import { type } from "arktype";
import { withWriting } from "@corbits-builder/plugin-ui/comments";
import { DesignOverrides, DesignSliders } from "./aesthetic/schema.ts";
import { scorecard, type Kind } from "./aesthetic/traits.ts";

// The other kinds set tokens the stylesheet already holds, so naming them too would give the
// designer two sources that can disagree.
const PROSE_KINDS: ReadonlySet<Kind> = new Set<Kind>([
  "buttons",
  "decoration",
  "empty-states",
  "layout",
  "tone",
  "typeface",
  "vocabulary",
]);

const LEAD =
  "The person's answers on the look, which this mockup follows. Each slider, where they left it, and what its cards ask beyond designs/styles.css:";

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
  const titles = new Map<string, string>();
  const lines = [LEAD];
  for (const section of scorecard(saved.values)) {
    const asks: string[] = [];
    for (const card of section.cards) {
      titles.set(card.key, card.title);
      if (PROSE_KINDS.has(card.look.kind))
        asks.push(`${card.title} (${card.not})`);
    }
    lines.push(
      `- ${section.lead} over ${section.other}, ${section.strength}: ${asks.join("; ")}`,
    );
  }
  if (saved.notes !== undefined)
    lines.push(`Their words beside the sliders: ${quoted(saved.notes)}`);
  if (added.notes !== undefined)
    lines.push(`Their words on the cards: ${quoted(added.notes)}`);
  const comments = withWriting(added.comments);
  if (comments.length > 0) lines.push("Their comments on the cards:");
  for (const { target, label, text } of comments) {
    let card = titles.get(target);
    if (card === undefined) card = label;
    lines.push(`- On ${quoted(card)}: ${quoted(text)}`);
  }
  return lines.join("\n");
}
