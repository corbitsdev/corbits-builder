import {
  tokenValues,
  type ThemeTokenFile,
} from "@corbits-builder/schemas/theme-tokens";
import type { CardOverrides } from "../aesthetic/schema.ts";
import {
  CARD_PICTURES,
  draws,
  PROSE_KINDS,
  samePicture,
  scorecard,
  wordsOn,
  type ScorecardCard,
} from "../aesthetic/traits.ts";
import { slidersOf, type Draft } from "./guided.ts";
import { scorecardTokens } from "./looks.ts";

const listed = (values: Readonly<Record<string, string>> = {}) =>
  Object.entries(values)
    .map(([name, css]) => `${name} ${css}`)
    .join(", ");

const valuesOf = (draft: Draft) => tokenValues(scorecardTokens(draft));

const sectionsOf = (draft: Draft) =>
  scorecard(slidersOf(draft).values, draft.overrides?.cardOverrides);

const picturesOf = (key: string) =>
  (CARD_PICTURES.get(key) ?? [])
    .map((title, at) => `${String(at + 1)} ${title}`)
    .join(", ");

/**
 * The scorecard as the person has it, card by card, with the values its pictures draw from, or
 * those of the finished design.
 */
export function scorecardSeen(draft: Draft, design?: ThemeTokenFile): string {
  const lines = ["What the person sees on the scorecard now:"];
  for (const { lead, other, position, id, cards } of sectionsOf(draft)) {
    lines.push(`${lead} over ${other} (${id} slider at ${String(position)})`);
    for (const card of cards) {
      // It names the lettering its slider suggests. The design has the fonts the person ended on.
      if (design !== undefined && card.look.kind === "typeface") continue;
      let line = `- ${card.key}: ${card.title}. ${card.not}.`;
      const words = wordsOn(card);
      if (words !== undefined)
        line += ` No picture, only the words "${words}".`;
      if (card.values !== undefined) line += ` You set ${listed(card.values)}.`;
      const pictures = picturesOf(card.key);
      if (pictures !== "") line += ` Its pictures: ${pictures}.`;
      lines.push(line);
    }
  }
  const inUse = tokenValues(design ?? scorecardTokens(draft));
  const values = [...inUse].map(([name, { css }]) => [name, css]);
  lines.push(
    `Its design values, by the names cardOverrides values takes: ${listed(Object.fromEntries(values))}.`,
  );
  return lines.join("\n");
}

const cardsOf = (draft: Draft) =>
  sectionsOf(draft).flatMap((section) => section.cards);

// The pictures are always drawn in the light colors.
const seenOn = (card: ScorecardCard, name: string, property: string) =>
  !name.includes(".dark.") && draws(card, property);

/** Each design value that differs, with the cards whose pictures draw it. */
function changedValues(before: Draft, after: Draft) {
  const old = valuesOf(before);
  const cards = cardsOf(after);
  return [...valuesOf(after)].flatMap(([name, { css, property }]) => {
    const from = old.get(name)?.css;
    if (from === css) return [];
    const on = cards.filter((card) => seenOn(card, name, property));
    return [{ name, from, css, on: on.map(({ key }) => key) }];
  });
}

/**
 * Whether a call's choice of picture shows, against the card before the call and against the card
 * its slider alone would leave, since a call can also hold a picture that a moved slider would change.
 */
function switches(card: ScorecardCard, before: Draft, after: Draft) {
  const { [card.key]: _change, ...others } =
    after.overrides?.cardOverrides ?? {};
  const saved = before.overrides?.cardOverrides?.[card.key];
  const cardOverrides = { ...others, ...(saved && { [card.key]: saved }) };
  const left = scorecard(slidersOf(after).values, cardOverrides);
  return [...cardsOf(before), ...left.flatMap(({ cards }) => cards)].some(
    (was) => was.key === card.key && !samePicture(was, card),
  );
}

/**
 * A design value two changed cards want differently. The design has one of each, so the card that
 * lost it would keep a title that is no longer true.
 */
function clash(key: string, draft: Draft): string | undefined {
  const cards = draft.overrides?.cardOverrides ?? {};
  for (const [name, css] of Object.entries(cards[key]?.values ?? {}))
    for (const [other, { title, values }] of Object.entries(cards)) {
      const theirs = values?.[name];
      if (theirs === undefined || theirs.toLowerCase() === css.toLowerCase())
        continue;
      return `${key} sets ${name} to ${css}, but ${other} ("${title ?? ""}") sets it to ${theirs}, and the design has only one ${name}. To change it, send ${other} in the same call too, with the same value and a title and not that are true of it, and tell the person both cards changed. To keep it, leave ${name} out of ${key}`;
    }
  return undefined;
}

/** Whether a call picks another picture under the title the card already had. */
function keepsTitle(card: ScorecardCard, before: Draft) {
  const was = cardsOf(before).find(({ key }) => key === card.key);
  if (was?.title !== card.title) return false;
  return was.look !== card.look || wordsOn(was) === card.title;
}

/** What is wrong with each card change whose words and picture would not change together. */
export function mismatches(
  before: Draft,
  after: Draft,
  changes: CardOverrides,
): string[] {
  const changed = changedValues(before, after);
  const saved = before.overrides?.cardOverrides ?? {};
  return cardsOf(after).flatMap((card) => {
    const { key, look } = card;
    const change = changes[key];
    if (change === undefined) return [];
    const { title, not, sample, values = {} } = change;
    if (title === undefined || not === undefined || !/^Not\s/.test(not))
      return [`${key} needs a title and a not that starts with "Not"`];
    const pictures = picturesOf(key);
    if (change.picture !== undefined && pictures === "")
      return [`${key} has no pictures to pick from, so leave out its picture`];
    const clashing = change.values && clash(key, after);
    if (clashing !== undefined) return [clashing];
    if (change.picture !== undefined && keepsTitle(card, before))
      return [
        `${key} would show another picture under the title it already has, "${title}". Send a title and a not that say what the new picture shows`,
      ];
    // Under words the card already had, its picture may only lose a value to a new one.
    const kept = saved[key];
    if (kept?.title === title && kept.not === not) {
      const lost = changed
        .filter(({ name, on }) => on.includes(key) && !(name in values))
        .map(({ name }) => name)
        .filter((name) => name in (kept.values ?? {}));
      if (change.values === undefined || lost.length === 0) return [];
      return [
        `${key} keeps its title but loses ${lost.join(", ")}, since values replace the ones a card had. Send the values it keeps too, or a new title and not`,
      ];
    }
    if (change.picture !== undefined && switches(card, before, after))
      return [];
    if (wordsOn(card) !== undefined) {
      if (look.kind === "buttons" && sample !== undefined) return [];
      if (look.kind !== "buttons" && PROSE_KINDS.has(look.kind)) return [];
    }
    if (changed.some(({ name, on }) => name in values && on.includes(key)))
      return [];
    const picture = { ...card, values };
    const drawn = [...valuesOf(after)]
      .filter(([name, { property }]) => seenOn(picture, name, property))
      .map(([name]) => name);
    let fix = `the picture on ${key} would not change with its title. It draws ${drawn.join(", ")}. If one of them can show what the title says, set it to a new value.`;
    if (pictures !== "")
      fix += ` If another of its pictures shows it, set picture to that one's number: ${pictures}.`;
    return [`${fix} If none can show it, leave out ${key}`];
  });
}

/** What a call changed on the scorecard, and on which cards the person can see it. */
export function scorecardChange(
  before: Draft,
  after: Draft,
  asked: readonly string[],
): string {
  const changed = changedValues(before, after);
  const redrawn = new Set(changed.flatMap(({ on }) => on));
  const lines = changed.map(
    ({ name, from, css, on }) =>
      `- ${name} from ${from ?? "nothing"} to ${css}, drawn on ${on.join(", ") || "no card"}`,
  );
  const old = new Map(cardsOf(before).map((card) => [card.key, card]));
  const cards = cardsOf(after);
  const switched = cards.filter((card) => {
    const was = old.get(card.key);
    if (card.picture === undefined || !CARD_PICTURES.has(card.key))
      return false;
    return was !== undefined && !samePicture(was, card);
  });
  if (lines.length > 0) lines.unshift("Your call changed these design values:");
  else if (switched.length === 0)
    lines.push("Your call changed no design value.");
  for (const { key, picture } of switched)
    lines.push(
      `The picture on ${key} is now picture ${String(picture)} of ${picturesOf(key)}.`,
    );
  for (const card of cards) {
    if (!asked.includes(card.key)) continue;
    const words = wordsOn(card);
    if (words !== undefined)
      lines.push(`${card.key} shows only the words "${words}", no picture.`);
    else if (!redrawn.has(card.key) && !switched.includes(card))
      lines.push(`The picture on ${card.key} looks the same as before.`);
  }
  lines.push(
    "If that is not what the person asked for, change it again or tell them what could not be done. Name the other cards that changed too.",
  );
  return lines.join("\n");
}
