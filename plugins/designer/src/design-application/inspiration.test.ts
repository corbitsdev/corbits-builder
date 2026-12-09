import { expect, test } from "bun:test";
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

type Asked = { chosen: string | undefined; chip: boolean; label: boolean };

test.each<[string, Draft, Asked]>([
  ["nothing chosen", {}, { chosen: undefined, chip: false, label: false }],
  ["a design picked", PICKED, { chosen: "quick", chip: true, label: false }],
  [
    "the quick way with its pick cleared",
    { path: "quick", design: "" },
    { chosen: "quick", chip: false, label: false },
  ],
  [
    "the guided way",
    { path: "guided", design: "" },
    { chosen: "guided", chip: false, label: true },
  ],
  [
    "the inspiration way",
    { path: "inspiration", design: "" },
    { chosen: "inspiration", chip: false, label: false },
  ],
])("with %s the box asks as it should", (_case, draft, asked) => {
  const { chosen, chip, label } = askingOf(draft);
  expect<Asked>({
    chosen,
    chip: chip !== undefined,
    label: label !== null,
  }).toEqual(asked);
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
