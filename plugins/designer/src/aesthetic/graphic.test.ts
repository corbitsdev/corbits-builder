import { expect, test } from "bun:test";
import { startingValue } from "./schema.ts";
import { draws, scorecard, SLIDERS } from "./traits.ts";

// Set by graphic.tsx or by Builder's own page, not by the design.
const OWN = /^(wb-|radius-(tile|xs|md)$|accent-width$|text-|warn$|panel-)/;

test("every design property the pictures read is known to redraw a card", async () => {
  const css = await Bun.file(`${import.meta.dir}/graphic.module.css`).text();
  const read = new Set(
    [...css.matchAll(/var\(--([\w-]+)/g)].map(([, name = ""]) => name),
  );
  const start = startingValue(SLIDERS);
  const cards = ([1, 2, 3, 4] as const).flatMap((stop) =>
    scorecard({
      ...start,
      "friendly-authority": stop,
      "playful-serious": stop,
      "young-mature": stop,
      "mass-elite": stop,
    }).flatMap((section) => section.cards),
  );
  const unknown = [...read].filter(
    (name) => !OWN.test(name) && !cards.some((card) => draws(card, name)),
  );
  expect(unknown).toEqual([]);
});
