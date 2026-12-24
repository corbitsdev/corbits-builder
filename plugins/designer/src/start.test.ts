import { describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Concept, Filed, StarterProject } from "@corbits-builder/plugin";
import {
  designNotesOf,
  ThemeTokenFile,
} from "@corbits-builder/schemas/theme-tokens";
import { atStop, startingValue, type Position } from "./aesthetic/schema.ts";
import { SLIDERS } from "./aesthetic/traits.ts";
import { conceptAssignment, fullTheme } from "./contract.ts";
import { slidersOf } from "./design-application/guided.ts";
import {
  composeSet,
  pairingById,
  paletteById,
} from "./design-application/palettes-and-pairings.ts";
import {
  quickDesignById,
  quickDesigns,
} from "./design-application/quick-designs.ts";
import prompt from "./prompt.ts";
import starter from "./start.ts";

const filed: Filed = {
  versions: new Map(),
  approved: () => undefined,
  document: unused,
  design: unused,
  startHere: () => undefined,
};

const FILED = ["filed:product_requirements"];
const QUIET = requireDesign("quiet");
const EDITORIAL = requireDesign("editorial");
const COMPOSED = composeSet(
  paletteById("glass"),
  pairingById("console"),
  slidersOf({}).values,
);
const STOP: Position = 4;
const ANSWERS = {
  sliderWords: "Calm for tired staff",
  cardWords: "Fewer buttons on each screen",
  comment: "No jokes in error messages",
  saidQuote: "It should feel handmade.",
  objectedQuote: "Neon gradients",
  materialName: "moodboard.png",
};
const GUIDED = {
  ...setOf({ id: "custom", tokens: COMPOSED }),
  "design.sliders": {
    values: { ...startingValue(SLIDERS), "friendly-authority": STOP },
    notes: ANSWERS.sliderWords,
  },
  "design.overrides": {
    inspiration: [
      {
        id: "shared-moodboard",
        source: "inspiration",
        title: "Warm paper tones from moodboard",
        from: "From your moodboard",
        materialNames: [ANSWERS.materialName],
      },
      {
        id: "said-handmade",
        source: "said",
        title: "Hand-drawn touches",
        from: "You said",
        quote: ANSWERS.saidQuote,
      },
      {
        id: "objected-neon",
        source: "objected",
        title: "No loud gradients",
        from: "You objected",
        quote: ANSWERS.objectedQuote,
      },
    ],
    notes: ANSWERS.cardWords,
    comments: {
      comments: [
        {
          id: "1",
          target: "friendly-authority/tone",
          label: "Tone",
          at: { x: 0.5, y: 0.5 },
          text: ANSWERS.comment,
        },
      ],
      writing: null,
    },
  },
};

const LOOK = { label: "Workbench", direction: "Tables for takings and bills." };
const OWN = { label: "Quiet ledger", direction: "Warm paper and ink text." };
const task = {
  instruction: "Design a café bookkeeping app.",
  lookIdeas: "Left to us.",
};

// The constants above call these helpers, so they are hoisted declarations.
function unused(): never {
  throw new Error("the designer's start does not call this");
}

function requireDesign(id: string) {
  const found = quickDesignById(id);
  if (found === undefined) throw new Error(`missing quick design ${id}`);
  return found;
}

function setOf({ id, tokens }: { id: string; tokens: unknown }) {
  return { "design.theme": id, "design.tokens": { [id]: tokens } };
}

function cardAtStop(kind: string) {
  const firstSlider = SLIDERS[0];
  if (firstSlider === undefined) throw new Error("expected slider");
  const card = firstSlider.cards.find(
    ({ stops }) => stops[0].look.kind === kind,
  );
  if (card === undefined) throw new Error(`no ${kind} card`);
  return atStop(card.stops, STOP).title;
}

function projectWith(
  facts: readonly string[],
  values: Readonly<Record<string, unknown>> = {},
  onFile: readonly string[] = [],
  inFlight: readonly string[] = [],
) {
  const assignments = new Map<string, string>();
  const project: StarterProject = {
    appStarters: new Map(),
    heldBack: unused,
    state: async () => ({
      facts: new Set(facts),
      personFacts: new Set(),
      approvalGates: { design: true, build: true },
      checks: [],
      preferences: {},
      artifacts: onFile.map((title) => ({ kind: "design_option", title })),
    }),
    values: async (names) =>
      Object.fromEntries(names.map((name) => [name, values[name] ?? null])),
    working: async () =>
      inFlight.map((concept, index) => ({
        runId: `active-${index}`,
        role: "designer",
        status: "running",
        state: "working",
        concept,
      })),
    startConcepts: async (options) =>
      options.concepts.map((concept: Concept, index) => {
        assignments.set(concept.label, options.assignment(filed, concept));
        return { concept: concept.label, runId: `run-${index}` };
      }),
    deploy: unused,
  };
  return { project, assignments };
}

const start = (input: Record<string, unknown>, project: StarterProject) =>
  starter.run(
    { workflow: "designer" },
    { formFactors: ["web-app"], ...input },
    project,
    "",
  );

async function refusal(promise: Promise<unknown>) {
  try {
    await promise;
  } catch (error) {
    if (error instanceof Error) return error.message;
  }
  throw new Error("the designer started");
}

describe("the person's chosen design", () => {
  test("preserves concept label and hands quick design layout notes to designer", async () => {
    for (const values of [
      {},
      setOf(QUIET),
      setOf({ id: "custom", tokens: COMPOSED }),
    ]) {
      const { project, assignments } = projectWith(FILED, values);
      await start({ ...task, concepts: [LOOK] }, project);
      expect([...assignments.keys()]).toEqual([LOOK.label]);
    }
    for (const design of quickDesigns) {
      const { project, assignments } = projectWith(FILED, setOf(design));
      await start({ ...task, concepts: [OWN] }, project);
      const notes = designNotesOf(design.tokens);
      if (notes === undefined) throw new Error(`${design.name} has no layout`);
      const [assignment] = assignments.values();
      for (const note of Object.values(notes.layout))
        expect(assignment).toContain(note);
    }
  });

  test("Editorial concept uses full theme only when no set is in use", async () => {
    const theme = fullTheme("Editorial");
    if (theme === undefined) throw new Error("no full theme is Editorial");
    const cases: readonly [boolean, Record<string, unknown>][] = [
      [false, setOf(EDITORIAL)],
      [true, {}],
    ];
    for (const [themed, values] of cases) {
      const { project, assignments } = projectWith(FILED, values);
      await start(
        { ...task, concepts: [{ ...OWN, label: "Editorial" }] },
        project,
      );
      const assignment = assignments.get("Editorial");
      expect(assignment?.includes(".inputs/theme/DESIGN.md")).toBe(themed);
      expect(assignment?.includes(".inputs/theme/example.html")).toBe(themed);
    }
  });

  test("chosen design omits create-a-theme.md and direction, even when a concept names a theme", () => {
    const notes = designNotesOf(ThemeTokenFile.assert(QUIET.tokens));
    const chosen = conceptAssignment(LOOK, task, { notes });
    expect(chosen).not.toContain("create-a-theme.md");
    expect(chosen).not.toContain(LOOK.direction);
    expect(chosen).toContain("tokens.css");

    const custom = conceptAssignment(OWN, task, undefined);
    expect(custom).toContain("create-a-theme.md");
    expect(custom).toContain(OWN.direction);
  });
});

describe("the person's chosen design (guided & validation)", () => {
  test("hands guided prose answers to designer and omits token-carried or invalid answers", async () => {
    const guided = projectWith(FILED, GUIDED);
    await start({ ...task, concepts: [OWN] }, guided.project);
    const [assignment] = guided.assignments.values();
    for (const words of [...Object.values(ANSWERS), cardAtStop("tone")])
      expect(assignment).toContain(words);
    expect(assignment).not.toContain(cardAtStop("corners"));

    const skipped: readonly [
      { id: string; tokens: unknown },
      Record<string, unknown>,
    ][] = [
      [QUIET, { ...setOf(QUIET), "design.sliders": null }],
      // A scorecard left before its set was made leaves these beside the quick design.
      [QUIET, { ...GUIDED, ...setOf(QUIET) }],
      [
        { id: "custom", tokens: COMPOSED },
        { ...GUIDED, "design.sliders": { values: {} } },
      ],
    ];
    for (const [set, values] of skipped) {
      const { project, assignments } = projectWith(FILED, values);
      await start({ ...task, concepts: [OWN] }, project);
      const notes = designNotesOf(ThemeTokenFile.assert(set.tokens));
      expect([...assignments.values()]).toEqual([
        conceptAssignment(OWN, task, { notes }),
      ]);
    }
  });

  test("refuses invalid or missing saved token sets with or without filed option", async () => {
    const badFile = { light: { primary: "#764a9c" } };
    const cases: readonly [string[], Record<string, unknown>][] = [
      [FILED, { "design.theme": "quiet", "design.tokens": { quiet: badFile } }],
      [
        FILED,
        {
          "design.theme": "custom",
          "design.tokens": { [QUIET.id]: QUIET.tokens },
        },
      ],
      [
        [...FILED, "filed:design_option"],
        { "design.theme": "bakery", "design.tokens": { bakery: badFile } },
      ],
      [
        [...FILED, "filed:design_option"],
        {
          "design.theme": "bakery",
          "design.tokens": { [QUIET.id]: QUIET.tokens },
        },
      ],
    ];
    for (const [facts, values] of cases) {
      const { project, assignments } = projectWith(facts, values);
      await refusal(start({ ...task, concepts: [LOOK] }, project));
      expect(assignments.size).toBe(0);
    }
  });
});

describe("design on file and start gate", () => {
  test("refuses a new label unless anotherDesign is true, naming the filed or running design", async () => {
    const filedDesign = projectWith(FILED, setOf(QUIET), [LOOK.label]);
    const text = await refusal(
      start({ ...task, concepts: [OWN] }, filedDesign.project),
    );
    expect(text).toContain(LOOK.label);
    expect(filedDesign.assignments.size).toBe(0);

    const running = projectWith(FILED, setOf(QUIET), [], [LOOK.label]);
    const activeText = await refusal(
      start({ ...task, concepts: [OWN] }, running.project),
    );
    expect(activeText).toContain(LOOK.label);
    expect(running.assignments.size).toBe(0);

    await start(
      { ...task, concepts: [OWN], anotherDesign: true },
      running.project,
    );
    expect(running.assignments.size).toBe(1);

    const again = { concepts: [LOOK], anotherDesign: true, idea: true };
    expect(
      await refusal(start({ ...task, ...again }, running.project)),
    ).toContain("active-0");
  });

  test("starts with valid guidance or allowed labels and refuses missing guidance or theme", async () => {
    const allowed: readonly [
      string[],
      Record<string, unknown>,
      string[],
      Record<string, unknown>,
    ][] = [
      [FILED, setOf(QUIET), [LOOK.label], { concepts: [LOOK] }],
      [
        FILED,
        setOf(QUIET),
        [LOOK.label],
        { concepts: [OWN], anotherDesign: true },
      ],
      [FILED, {}, [], { concepts: [OWN], createTheme: true }],
      [["app_exists"], {}, [], { concepts: [LOOK] }],
      [
        [],
        {},
        [],
        { concepts: [LOOK], audience: "Café owners.", screens: ["Today"] },
      ],
    ];
    for (const [facts, values, onFile, input] of allowed) {
      const { project, assignments } = projectWith(facts, values, onFile);
      await start({ ...task, ...input }, project);
      expect(assignments.size).toBe(1);
    }

    const refused: readonly [
      string[],
      Record<string, unknown>,
      Record<string, unknown>,
    ][] = [
      [[], {}, { concepts: [LOOK] }],
      [[], {}, { concepts: [LOOK], audience: "Café owners." }],
      [
        FILED,
        { "layout.navigation": "sidebar", "layout.records": "table" },
        { concepts: [OWN] },
      ],
    ];
    for (const [facts, values, input] of refused) {
      const { project, assignments } = projectWith(facts, values);
      await refusal(start({ ...task, ...input }, project));
      expect(assignments.size).toBe(0);
    }
  });
});

describe("the designer's own prompt", () => {
  // It takes these rules from the web app form factor's file, so a change there must not reach it.
  test("without form factors, gives the rules of a web page word for word", () => {
    expect(prompt.default).toContain(`## Layout and tokens
- Take every color, border, corner, shadow, and font from tokens.css, never a hardcoded value. Light and dark both come from the tokens, so design each screen once.
- Keep a clear hierarchy from 390px to 1280px, with no clipped text or sideways scroll. Wide tables scroll inside their own container.
- Align edges, icons, and labels, keep button heights even within a row, and set figures in tabular-nums.
- Keep main navigation to the top-level sections, clear of the content it sits above or beside.

## How to work`);
    expect(prompt.default).toContain(
      "- Fix what bun .inputs/links.ts lists (with --idea for a one-screen idea). Then capture the screens for review, look over those same pictures and the riskiest screen at phone width, and fix any flaw you see.",
    );
  });
});

describe("the mockup's static checks", () => {
  test("pass an illustrated mockup and name each missing target and unreachable screen", async () => {
    const folder = await mkdtemp(join(tmpdir(), "builder-links-"));
    const page = join(folder, "index.html");
    const script = join(import.meta.dir, "links.ts");
    const cases: readonly [string, number, string][] = [
      [
        '<svg><path d="M0 0h9" /></svg><a href="#/orders/empty">Orders</a><button data-open="new" data-toast="note">New</button>',
        0,
        "has its target",
      ],
      ['<a href="#/gone">Gone</a>', 1, "#/gone"],
      ['<a href="#/home/empty">None</a>', 1, "#/home/empty"],
      ['<button data-open="note">Note</button>', 1, 'data-open="note"'],
      ['<button data-toast="gone">Toast</button>', 1, 'data-toast="gone"'],
      ['<a href="#/home">Home</a>', 1, 'data-screen="orders"'],
    ];
    try {
      for (const [controls, exitCode, said] of cases) {
        await Bun.write(
          page,
          `<section data-screen="home">${controls}</section>
<section data-screen="orders"><div data-state="empty"></div></section>
<dialog id="new"></dialog><p id="note"></p>`,
        );
        const run = Bun.spawnSync([process.execPath, script, page]);
        expect(run.exitCode).toBe(exitCode);
        expect(run.stdout.toString()).toContain(said);
      }
    } finally {
      await rm(folder, { recursive: true });
    }
  });
});
