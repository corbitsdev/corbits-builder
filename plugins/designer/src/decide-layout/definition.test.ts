import { expect, test } from "bun:test";
import { validateInput } from "@corbits-builder/plugin";
import { COMMENT_MAX_LENGTH } from "@corbits-builder/plugin-ui/comments";
import screen, {
  pickedOn,
  questionOf,
  recordsNavigation,
  sendOn,
} from "./definition.ts";
import { MAX_WORDS_LENGTH, Output } from "./schema.ts";

type Draft = Parameters<typeof sendOn>[1];
type Project = Record<string, unknown>;

const NESTED = { name: "Picks", pages: ["This month"] };
const PLAIN = { name: "Members", pages: [] };
const COMPARED = { name: "Books", fields: ["Title", "Author"], compared: true };
const ONE_FIELD = { name: "Tags", fields: ["Name"], compared: false };
const FOUR = ["A", "B", "C", "D"].map((name) => ({ name, pages: [] }));

const outline = (
  mostlyOn: string,
  sections: readonly object[],
  lists: readonly object[],
): Project => ({ "requirements.outline": { mostlyOn, sections, lists } });

const pin = (target: string, label: string, text: string) => ({
  id: target,
  target,
  label,
  at: { x: 0.5, y: 0.5 },
  text,
});

const BOTH = outline("computer", [NESTED, PLAIN], [COMPARED]);
const NAV_ONLY = outline("computer", [NESTED, PLAIN], [ONE_FIELD]);
const REC_ONLY = outline("phone", [NESTED, PLAIN], [COMPARED]);
const PICKED: Draft = { navigation: "top-bar", records: "cards" };
const ON_NAV: Draft = { navigation: "top-bar" };
const ON_REC: Draft = { navigation: "top-bar", step: "records" };
const CARDS: Draft = { records: "cards" };
const noted = (notes: NonNullable<Draft["notes"]>): Draft => ({
  ...ON_REC,
  notes,
});

const open = (project: Project) =>
  validateInput("designer decide-layout", screen, {}, undefined, project);

function prepared(project: Project) {
  const opened = open(project);
  if (!opened.ok || opened.prepared === undefined)
    throw new Error(`The screen refused: ${JSON.stringify(opened)}`);
  return opened.prepared;
}

test("refuses missing, malformed, or blank-section outlines", () => {
  expect(open({ "requirements.outline": undefined }).ok).toBe(false);
  expect(open({ "requirements.outline": { sections: [] } }).ok).toBe(false);
  expect(
    open(outline("computer", [{ name: "  ", pages: [] }, PLAIN], [COMPARED]))
      .ok,
  ).toBe(false);
});

test("sendOn assembles answers, clears deleted comments after Back, and keeps long notes valid", () => {
  const both = prepared(BOTH);
  expect(sendOn(both, {}, ON_NAV, " a ")).toEqual({
    draft: noted({ navigation: "a" }),
  });

  // Deleted navigation comment after Back clears stale navigation note while keeping records note.
  const backDraft: Draft = {
    ...PICKED,
    step: "navigation",
    notes: { navigation: "On the Top bar diagram: x", records: "b" },
    comments: { navigation: { comments: [], writing: null } },
  };
  expect(sendOn(both, backDraft, ON_NAV, "")).toEqual({
    draft: noted({ records: "b" }),
  });

  const withComment = sendOn(
    both,
    {
      ...noted({ navigation: "a" }),
      comments: {
        records: { comments: [pin("cards", "Cards", "c")], writing: null },
      },
    },
    CARDS,
    "b",
  );
  expect(withComment).toEqual({
    answer: { ...PICKED, details: "a\nb\nOn the Cards diagram: c" },
  });

  const long = sendOn(
    both,
    {
      ...noted({ navigation: "a".repeat(MAX_WORDS_LENGTH) }),
      comments: {
        records: {
          comments: ["c", "d", "e"].map((ch) =>
            pin(ch, "Cards", ch.repeat(COMMENT_MAX_LENGTH)),
          ),
          writing: null,
        },
      },
    },
    CARDS,
    "b".repeat(MAX_WORDS_LENGTH),
  );
  if (!("answer" in long)) throw new Error("Expected answer");
  expect(Output.allows(long.answer)).toBe(true);
  expect(long.answer.details).toMatch(
    new RegExp(`On the Cards diagram: e{${String(COMMENT_MAX_LENGTH)}}$`),
  );

  expect(sendOn(prepared(NAV_ONLY), {}, ON_NAV, "")).toEqual({
    answer: ON_NAV,
  });
  expect(sendOn(prepared(REC_ONLY), {}, CARDS, "")).toEqual({ answer: CARDS });
});

test("changing navigation pick after Back clears stale note and keeps only matching comments", () => {
  const onTop = pin("top-bar", "Top bar", "x");
  const onSide = pin("sidebar", "Sidebar", "y");
  const draft: Draft = {
    ...noted({ navigation: "a", records: "b" }),
    comments: { navigation: { comments: [onTop, onSide], writing: null } },
  };
  expect(pickedOn(draft, ON_NAV)).toEqual(ON_NAV);
  expect(pickedOn(draft, { navigation: "sidebar" })).toEqual({
    navigation: "sidebar",
    notes: { records: "b" },
    comments: { navigation: { comments: [onSide], writing: null } },
  });
});

test("questionOf and recordsNavigation respect picks, removals, and single-question outlines", () => {
  const both = prepared(BOTH);
  expect(questionOf(both, ON_REC)).toBe("records");
  expect(questionOf(both, { ...ON_REC, navigation: "" })).toBe("navigation");
  expect(questionOf(prepared(REC_ONLY), {})).toBe("records");

  expect(
    recordsNavigation(prepared(outline("computer", [PLAIN], [COMPARED])), {}),
  ).toBe("top-bar");
  expect(
    recordsNavigation(prepared(outline("phone", FOUR, [COMPARED])), {}),
  ).toBe("sidebar");
  expect(recordsNavigation(both, ON_NAV)).toBe("top-bar");
  expect(recordsNavigation(both, { navigation: "" })).toBe("sidebar");
});
