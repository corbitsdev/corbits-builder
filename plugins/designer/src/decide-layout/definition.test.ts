import { expect, test } from "bun:test";
import { validateInput } from "@corbits-builder/plugin";
import screen, { answerOf, recordsNavigation, text } from "./definition.ts";

type Draft = Parameters<typeof answerOf>[1];
type Project = Record<string, unknown>;

const NESTED = { name: "Picks", pages: ["This month"] };
const PLAIN = { name: "Members", pages: [] };
const COMPARED = { name: "Books", fields: ["Title", "Author"], compared: true };
const ONE_FIELD = { name: "Tags", fields: ["Name"], compared: false };
const FOUR_SECTIONS = ["Today", "Week", "Month", "Year"].map((name) => ({
  name,
  pages: [],
}));

// Each recommends a sidebar and a table, so a pick of top bar and cards is the person's own.
const BOTH = outline("computer", [NESTED, PLAIN], [COMPARED]);
const NAVIGATION_ONLY = outline("computer", [NESTED, PLAIN], [ONE_FIELD]);
const RECORDS_ONLY = outline("phone", [NESTED, PLAIN], [COMPARED]);
const PICKED: Draft = { navigation: "top-bar", records: "cards" };

function outline(
  mostlyOn: string,
  sections: readonly object[],
  lists: readonly object[],
) {
  return { "requirements.outline": { mostlyOn, sections, lists } };
}

function open(project: Project) {
  return validateInput(
    "designer decide-layout",
    screen,
    {},
    undefined,
    project,
  );
}

function prepared(project: Project) {
  const opened = open(project);
  if (!opened.ok || opened.prepared === undefined)
    throw new Error(`The screen refused: ${JSON.stringify(opened)}`);
  return opened.prepared;
}

function refusedWith(project: Project) {
  const opened = open(project);
  if (opened.ok) throw new Error("The screen opened");
  const [wrong] = opened.refusal.wrong;
  if (wrong === undefined) throw new Error("The refusal names nothing wrong");
  return wrong;
}

test("a plan holds the screen before any outline, asking nothing yet", () => {
  expect(prepared({})).toMatchObject({ navigation: null, records: null });
});

test.each([
  [
    "an unsaved outline",
    { "requirements.outline": undefined },
    text.refused.noOutline.otherwise,
  ],
  [
    "an outline with nothing to ask",
    outline("phone", [NESTED, PLAIN], [ONE_FIELD]),
    text.refused.nothingToAsk.otherwise,
  ],
])("%s refuses the screen", (_case, project, otherwise) => {
  expect(refusedWith(project).otherwise).toBe(otherwise);
});

test.each([
  [
    "an outline that is not one",
    { "requirements.outline": { sections: [] } },
    "mostlyOn",
  ],
  [
    "an outline of more sections than it holds",
    outline("computer", Array(21).fill(PLAIN), [COMPARED]),
    "sections",
  ],
])(
  "%s refuses the screen with what does not fit",
  (_case, project, failing) => {
    const wrong = refusedWith(project);
    expect(wrong.otherwise).toBe(text.refused.unfit.otherwise);
    expect(wrong.problem).toContain(failing);
  },
);

test.each<[string, Project, Draft, Draft | undefined]>([
  ["nothing picked", BOTH, {}, undefined],
  [
    "only navigation picked of both",
    BOTH,
    { navigation: "top-bar" },
    undefined,
  ],
  ["only records picked of both", BOTH, { records: "cards" }, undefined],
  ["both picked", BOTH, PICKED, PICKED],
  [
    "navigation, the one asked",
    NAVIGATION_ONLY,
    PICKED,
    { navigation: "top-bar" },
  ],
  ["records, the one asked", RECORDS_ONLY, PICKED, { records: "cards" }],
])("the answer to a draft with %s", (_case, project, draft, answer) => {
  expect<unknown>(answerOf(prepared(project), draft)).toEqual(answer);
});

test.each<[string, Project, Draft, string]>([
  [
    "one section, which the mockups draw as a top bar",
    outline("computer", [PLAIN], [COMPARED]),
    {},
    "top-bar",
  ],
  [
    "four sections on a phone, which the mockups draw as a sidebar",
    outline("phone", FOUR_SECTIONS, [COMPARED]),
    {},
    "sidebar",
  ],
  ["a recommended navigation not yet picked", BOTH, {}, "sidebar"],
  ["a picked navigation", BOTH, { navigation: "top-bar" }, "top-bar"],
])(
  "the records diagrams draw the navigation for %s",
  (_case, project, draft, drawn) => {
    expect<string>(recordsNavigation(prepared(project), draft)).toBe(drawn);
  },
);
