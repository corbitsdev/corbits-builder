import { tokenValues } from "@corbits-builder/schemas/theme-tokens";
import { draws, scorecard, wordsOn } from "../aesthetic/traits.ts";
import { slidersOf, type Draft } from "./guided.ts";
import { scorecardTokens } from "./looks.ts";

const listed = (values: Readonly<Record<string, string>> = {}) =>
  Object.entries(values)
    .map(([name, css]) => `${name} ${css}`)
    .join(", ");

const valuesOf = (draft: Draft) => tokenValues(scorecardTokens(draft));

const cardsOf = (draft: Draft) =>
  scorecard(slidersOf(draft).values, draft.overrides?.cardOverrides);

/** The scorecard as the person has it, card by card, with every value its pictures draw from. */
export function scorecardSeen(draft: Draft): string {
  const lines = ["What the person sees on the scorecard now:"];
  for (const { lead, other, position, id, cards } of cardsOf(draft)) {
    lines.push(`${lead} over ${other} (${id} slider at ${String(position)})`);
    for (const card of cards) {
      let line = `- ${card.key}: ${card.title}. ${card.not}.`;
      const words = wordsOn(card);
      if (words !== undefined)
        line += ` No picture, only the words "${words}".`;
      if (card.values !== undefined) line += ` You set ${listed(card.values)}.`;
      lines.push(line);
    }
  }
  const values = [...valuesOf(draft)].map(([name, { css }]) => [name, css]);
  lines.push(
    `Its design values, by the names cardOverrides values takes: ${listed(Object.fromEntries(values))}.`,
  );
  return lines.join("\n");
}

/** What a call changed on the scorecard, and on which cards the person can see it. */
export function scorecardChange(
  before: Draft,
  after: Draft,
  asked: readonly string[],
): string {
  const old = valuesOf(before);
  const cards = cardsOf(after).flatMap((section) => section.cards);
  const redrawn = new Set<string>();
  const lines: string[] = [];
  for (const [name, { css, property }] of valuesOf(after)) {
    const from = old.get(name)?.css;
    if (from === css) continue;
    const on = cards.filter((card) => draws(card, property));
    for (const { key } of on) redrawn.add(key);
    const seen = on.map(({ key }) => key).join(", ") || "no card";
    lines.push(
      `- ${name} from ${from ?? "nothing"} to ${css}, drawn on ${seen}`,
    );
  }
  if (lines.length === 0) lines.push("Your call changed no design value.");
  else lines.unshift("Your call changed these design values:");
  for (const card of cards) {
    if (!asked.includes(card.key)) continue;
    const words = wordsOn(card);
    if (words !== undefined)
      lines.push(`${card.key} shows only the words "${words}", no picture.`);
    else if (!redrawn.has(card.key))
      lines.push(`The picture on ${card.key} looks the same as before.`);
  }
  lines.push(
    "If that is not what the person asked for, change it again or tell them what could not be done. Name the other cards that changed too.",
  );
  return lines.join("\n");
}
