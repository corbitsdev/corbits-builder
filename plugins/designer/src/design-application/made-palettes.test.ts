import { expect, test } from "bun:test";
import definition from "./definition.ts";
import { sendOn, type Draft } from "./guided.ts";
import { answerOf } from "./inspiration.ts";
import { lookOf } from "./looks.ts";
import { designById, MadePalettes } from "./made-palettes.ts";

const CREAM = {
  name: "Patisserie",
  why: "Cream walls and dark green doors.",
  page: "#f4eddc",
  card: "#fffdf6",
  text: "#1b3327",
  main: "#1e3d2f",
  highlight: "#c9a86a",
};
const NIGHT = {
  name: "Night Sky",
  why: "The sky an hour after sunset.",
  page: "#0a1838",
  card: "#14244c",
  text: "#eef2fb",
  main: "#ffd400",
  highlight: "#7fb0ff",
};
const PALETTES: MadePalettes = [CREAM, NIGHT];

test.each([
  [CREAM, "light", "#ffffff"],
  [NIGHT, "dark", "#000000"],
] as const)(
  "$name looks as the agent made it, and opens in its own mode",
  (palette, home, onButton) => {
    const design = designById(`app:${palette.name}`, PALETTES);
    expect(design?.home).toBe(home);
    expect(design?.look[home]).toMatchObject({
      background: palette.page,
      card: palette.card,
      foreground: palette.text,
      primary: palette.main,
      "primary-foreground": onButton,
      chart: palette.highlight,
    });
  },
);

test("a palette with text that cannot be read on its cards is refused", () => {
  expect(MadePalettes.allows([CREAM, { ...NIGHT, card: "#ffffff" }])).toBe(
    false,
  );
});

type Project = Record<string, unknown>;

function saved(sent: ReturnType<typeof sendOn>): Project {
  if (sent === undefined || !("answer" in sent)) throw new Error("Not sent");
  const project: Project = {};
  for (const [name, write] of Object.entries(definition.writes ?? {}))
    project[name] = write?.(sent.answer);
  return project;
}

test("a picked palette is saved and still picked later, until the agent brings others", () => {
  const quick: Draft = {
    path: "quick",
    design: "app:Night Sky",
    palettes: PALETTES,
  };
  const stepped: Draft = {
    path: "inspiration",
    step: "typography",
    ideas: "Stars",
    palette: "app:Night Sky",
    pairing: "editorial",
    palettes: PALETTES,
  };
  expect(lookOf(stepped)?.dark["background"]).toBe(NIGHT.page);
  for (const [draft, sent] of [
    [{ design: quick.design }, answerOf(quick, "")],
    [
      { palette: stepped.palette, pairing: stepped.pairing },
      sendOn(stepped, ""),
    ],
  ] as const) {
    const project = saved(sent);
    const again = definition.prepare?.({}, project);
    expect(again?.saved).toMatchObject(draft);
    expect(again?.palettes).toEqual(PALETTES);
    const others = definition.prepare?.(
      { palettes: [CREAM, { ...CREAM, name: "Boulangerie" }] },
      project,
    );
    expect(others?.saved?.design ?? "").toBe("");
    expect(others?.saved?.palette ?? "").toBe("");
  }
});
