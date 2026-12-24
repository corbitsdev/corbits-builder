import { expect, test } from "bun:test";
import { type } from "arktype";
import {
  fromTokenFile,
  ThemeTokenFile,
  type Scheme,
} from "@corbits-builder/schemas/theme-tokens";
import {
  Look,
  STOPS,
  type Position,
  type SliderValues,
} from "../aesthetic/schema.ts";
import { scorecard } from "../aesthetic/traits.ts";
import { lookAnswers } from "../look-answers.ts";
import { GUIDED_START, NO_OVERRIDES, openingOn, pathChange } from "./guided.ts";
import { homeOf, lookOf } from "./looks.ts";
import {
  composeSet,
  pairingById,
  pairings,
  paletteById,
  recommendedOn,
  swatchesOf,
  typefacesOf,
  type Element,
  type Picks,
} from "./palettes-and-pairings.ts";
import { quickDesigns } from "./quick-designs.ts";

const CARD_TOKENS = new Set([
  "accent",
  "radius",
  "radius-control",
  "radius-lg",
  "radius-sm",
  "success",
  "warning",
]);
const GLASS = paletteById("glass");

const allAt = (stop: Position): SliderValues => ({
  "friendly-authority": stop,
  "playful-serious": stop,
  "young-mature": stop,
  "mass-elite": stop,
});

function withoutCardTokens(scheme: Scheme): Scheme {
  const kept: Record<string, string> = {};
  for (const [name, value] of Object.entries(scheme)) {
    if (!CARD_TOKENS.has(name)) kept[name] = value;
  }
  return kept;
}

test("every palette tile shows four distinct colors from its home scheme", () => {
  for (const design of quickDesigns) {
    const scheme = design.home ?? "light";
    const values = new Set(Object.values(design.look[scheme]));
    const swatches = swatchesOf(paletteById(design.id));
    expect(new Set(swatches).size).toBe(4);
    for (const color of swatches) expect(values.has(color)).toBe(true);
  }
});

test("every quick design's composed set is a valid ThemeTokenFile keeping non-card tokens", () => {
  for (const design of quickDesigns) {
    const composed = composeSet(
      paletteById(design.id),
      pairingById(design.id),
      allAt(2),
    );
    expect(ThemeTokenFile.allows(composed)).toBe(true);
    const { light, dark } = fromTokenFile(composed);
    expect(withoutCardTokens(light)).toEqual(
      withoutCardTokens(design.look.light),
    );
    expect(withoutCardTokens(dark)).toEqual(
      withoutCardTokens(design.look.dark),
    );
  }
});

test("composeSet produces valid ThemeTokenFiles whose stop 1 and stop 4 differ across card tokens", () => {
  const low = composeSet(GLASS, pairingById("console"), allAt(1));
  const high = composeSet(GLASS, pairingById("console"), allAt(4));
  expect(ThemeTokenFile.allows(low)).toBe(true);
  expect(ThemeTokenFile.allows(high)).toBe(true);
  const lowLook = fromTokenFile(low);
  const highLook = fromTokenFile(high);
  expect(low.radius).not.toEqual(high.radius);
  expect(lowLook.light["success"]).not.toBe(highLook.light["success"]);
  expect(lowLook.light["success-foreground"]).not.toBe(
    highLook.light["success-foreground"],
  );
  expect(lowLook.light["accent"]).not.toBe(highLook.light["accent"]);
  expect(low.motion).not.toEqual(high.motion);
  expect(low.space).not.toEqual(high.space);
});

test.each<[Element, Picks, string | undefined]>([
  ["pairing", { palette: "glass" }, "glass"],
  ["palette", { pairing: "console" }, "console"],
  ["pairing", { palette: "glass", pairing: "console" }, undefined],
  ["pairing", { palette: "", pairing: "console" }, undefined],
])("recommendedOn(%s, %p) -> %p", (element, picks, id) => {
  const recommended = recommendedOn(element, picks);
  expect(recommended?.id).toBe(id);
  expect(recommended?.design.id).toBe(id);
});

test("every value a card can show changes the tokens, the recommended fonts or the designer's brief", () => {
  const values = allAt(2);
  const reached = (key: string, look: Look) => {
    const card = { look, title: "Own title", not: "Not the preset" };
    const overrides = { ...NO_OVERRIDES, cardOverrides: { [key]: card } };
    return JSON.stringify([
      composeSet(GLASS, pairingById("quiet"), values, overrides.cardOverrides),
      recommendedOn("pairing", { sliders: values, overrides })?.id,
      lookAnswers({ values }, overrides),
    ]);
  };
  const stops = STOPS.map((stop) =>
    scorecard(allAt(stop)).flatMap(({ cards }) => cards),
  );
  const lost: string[] = [];
  for (const [index, { key, look }] of stops[1]?.entries() ?? [])
    for (const field of Object.keys(look)) {
      if (field === "kind") continue;
      const looks = stops.flatMap((cards) => {
        const value = new Map(Object.entries(cards[index]?.look ?? {}));
        const changed = Look({ ...look, [field]: value.get(field) });
        return changed instanceof type.errors ? [] : [changed];
      });
      const shown = new Set(looks.map((each) => JSON.stringify(each)));
      const kept = new Set(looks.map((each) => reached(key, each)));
      if (kept.size < shown.size) lost.push(`${key} ${field}`);
    }
  expect(lost).toEqual([]);
});

// The scorecard tells the person this, so a pair that has it must change those words.
test("no font pair has serif body text", () => {
  const serif = pairings.filter((pairing) =>
    /(^|[,\s])serif\b/i.test(
      typefacesOf(pairing).body.replace(/sans-serif/g, ""),
    ),
  );
  expect(serif).toEqual([]);
});

test("guided slider contract: modern never recommends serif, sharp corners are 0px, inspiration keeps palette corners, and prose omits typeface", () => {
  const isSerif = (id: string) =>
    /(^|[,\s])serif\b/i.test(typefacesOf(pairingById(id)).heading) &&
    !/\bsans-serif\b/i.test(typefacesOf(pairingById(id)).heading);

  // 1. Sweep Modern (1, 2) and Classic (3, 4) across every palette.
  for (const design of quickDesigns) {
    for (const stop of [1, 2] as const) {
      const rec = recommendedOn("pairing", {
        palette: design.id,
        sliders: { ...allAt(2), "young-mature": stop },
      });
      if (rec === undefined) throw new Error(`no modern rec for ${design.id}`);
      expect(isSerif(rec.id)).toBe(false);
    }
    for (const stop of [3, 4] as const) {
      const rec = recommendedOn("pairing", {
        palette: design.id,
        sliders: { ...allAt(2), "young-mature": stop },
      });
      if (rec === undefined) throw new Error(`no classic rec for ${design.id}`);
      expect(isSerif(rec.id)).toBe(true);
    }
  }

  // A lettering card with its own look picks the pairing over its slider.
  const lettered = recommendedOn("pairing", {
    sliders: allAt(4),
    overrides: {
      ...NO_OVERRIDES,
      cardOverrides: {
        "young-mature/typeface": {
          look: { kind: "typeface", heading: "sans" },
        },
      },
    },
  });
  expect(isSerif(lettered?.id ?? "")).toBe(false);

  // 2. Sharp corners stop (friendly-authority = 4) sets 0px across all corner tokens.
  const sharp = fromTokenFile(
    composeSet(GLASS, pairingById("quiet"), {
      ...allAt(2),
      "friendly-authority": 4,
    }),
  );
  expect(sharp.light["radius"]).toBe("0px");
  expect(sharp.light["radius-sm"]).toBe("0px");
  expect(sharp.light["radius-lg"]).toBe("0px");
  expect(sharp.light["radius-control"]).toBe("0px");

  // 3. Without sliders (inspiration path), sharp palettes preserve their own corners.
  const editorialCustom = fromTokenFile(
    composeSet(paletteById("editorial"), pairingById("quiet")),
  );
  expect(editorialCustom.light["radius"]).toBe("0px");
  const consoleCustom = fromTokenFile(
    composeSet(paletteById("console"), pairingById("quiet")),
  );
  expect(consoleCustom.light["radius"]).toBe("2px");

  // 4. Designer prose omits typeface so it cannot contradict saved stylesheet fonts.
  const prose = lookAnswers({ values: allAt(1) }, NO_OVERRIDES);
  expect(prose).toBeDefined();
  const typefaceCards = scorecard(allAt(1))
    .flatMap((section) => section.cards)
    .filter((card) => card.look.kind === "typeface");
  expect(typefaceCards.length).toBeGreaterThan(0);
  for (const card of typefaceCards) {
    expect(prose).not.toContain(card.title);
  }
  const commented = lookAnswers(
    { values: allAt(1) },
    {
      ...NO_OVERRIDES,
      cardOverrides: {
        "young-mature/typeface": {
          look: { kind: "typeface", heading: "serif" },
          title: "Serif lettering",
          not: "Not geometric",
        },
      },
    },
  );
  expect(commented).toBeDefined();
  expect(commented).not.toContain("Serif lettering");

  // 5. Color Theme recommends from sliders on first visit, and homeOf preserves dark palettes.
  const darkRec = recommendedOn("palette", {
    sliders: { ...allAt(2), "friendly-authority": 4, "playful-serious": 4 },
  });
  expect(darkRec?.id).toBe("console");
  expect(darkRec?.source).toBe("sliders");
  expect(homeOf({ palette: "console" })).toBe("dark");
  expect(homeOf({ palette: "quiet" })).toBe("light");

  // 6. Changing sliders after Back still recommends the new slider match over a stale pick.
  const afterBack = recommendedOn("palette", {
    palette: "editorial",
    sliders: { ...allAt(1), "playful-serious": 1, "young-mature": 1 },
  });
  expect(afterBack?.id).toBe("color-field");
  expect(afterBack?.source).toBe("sliders");

  // 7. Switching from Guided to Inspiration ignores stale draft.sliders in previews and openingOn.
  const switchedToInspiration = {
    ...GUIDED_START,
    ...pathChange("inspiration"),
    palette: "editorial",
    pairing: "quiet",
  };
  expect(lookOf(switchedToInspiration)?.light["radius"]).toBe("0px");
  expect(
    openingOn({ ...GUIDED_START, ...pathChange("inspiration") }, "color")
      .palette,
  ).toBe("quiet");
});
