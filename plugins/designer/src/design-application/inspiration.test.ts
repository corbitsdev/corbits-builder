import { expect, test } from "bun:test";
import { text } from "./definition.ts";
import { GUIDED_START, type Draft } from "./guided.ts";
import { answerOf, askingOf } from "./inspiration.ts";

const PICKED: Draft = { path: "quick", design: "corner-bakery" };
const WORDS = "Warm, like example.com";
const INSPIRED: Draft = {
  path: "inspiration",
  design: "",
  ideas: WORDS,
  step: "color",
};

test.each<[string, Draft, Partial<ReturnType<typeof askingOf>>]>([
  [
    "nothing chosen",
    {},
    {
      chosen: undefined,
      placeholder: text.describe,
      chip: undefined,
      label: null,
    },
  ],
  [
    "a design picked",
    PICKED,
    {
      chosen: "quick",
      placeholder: text.addDetails,
      chip: text.use("Corner bakery"),
      label: null,
    },
  ],
  [
    "the quick way with its pick cleared",
    { path: "quick", design: "" },
    {
      chosen: "quick",
      placeholder: text.describe,
      chip: undefined,
      label: null,
    },
  ],
  [
    "the guided way",
    { path: "guided", design: "" },
    { chosen: "guided", chip: undefined, label: text.guide },
  ],
  [
    "the inspiration way",
    { path: "inspiration", design: "" },
    { chosen: "inspiration", chip: undefined, label: null },
  ],
])("with %s the box asks as it should", (_case, draft, asking) => {
  expect(askingOf(draft)).toMatchObject(asking);
});

test.each<[string, Draft, string, ReturnType<typeof answerOf>]>([
  ["nothing chosen or typed", {}, " ", undefined],
  ["words alone", {}, ` ${WORDS} `, { draft: INSPIRED }],
  [
    "a pick alone",
    PICKED,
    "",
    { answer: { path: "quick", design: "corner-bakery" } },
  ],
  [
    "a pick with words",
    PICKED,
    WORDS,
    { answer: { path: "quick", design: "corner-bakery", details: WORDS } },
  ],
  ["the quick way with no pick", { path: "quick", design: "" }, "", undefined],
  [
    "the quick way with no pick, typed",
    { path: "quick", design: "" },
    WORDS,
    undefined,
  ],
  [
    "the guided way",
    { path: "guided", design: "" },
    "",
    { draft: GUIDED_START },
  ],
  ["the guided way, typed", { path: "guided", design: "" }, WORDS, undefined],
  ["the inspiration way", { path: "inspiration", design: "" }, "", undefined],
  [
    "the inspiration way, typed",
    { path: "inspiration", design: "" },
    WORDS,
    { draft: INSPIRED },
  ],
])("with %s Send does what it should", (_case, draft, words, sent) => {
  expect(answerOf(draft, words)).toEqual(sent);
});
