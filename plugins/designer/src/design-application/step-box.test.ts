import { expect, test } from "bun:test";
import { text } from "./definition.ts";
import { GUIDED_START, type Draft } from "./guided.ts";
import type { Step } from "./schema.ts";
import { stepBoxOf, type StepBox } from "./step-box.ts";

const PICKED: Draft = { ...GUIDED_START, palette: "sage", pairing: "clean" };
const CLEARED: Draft = { ...GUIDED_START, palette: "", pairing: "" };

test.each<[Step, Draft, Partial<StepBox>]>([
  [
    "sliders",
    GUIDED_START,
    {
      question: text.steps.sliders.question,
      label: text.steps.sliders.send,
      chip: undefined,
    },
  ],
  [
    "scorecard",
    GUIDED_START,
    {
      question: text.steps.scorecard.question,
      label: text.steps.scorecard.send,
      chip: undefined,
    },
  ],
  ["color", CLEARED, { question: undefined, label: null, chip: undefined }],
  ["color", PICKED, { chip: "Sage", clear: { palette: "" } }],
  ["typography", CLEARED, { label: null, chip: undefined }],
  ["typography", PICKED, { chip: "Clean", clear: { pairing: "" } }],
])("on %s the box shows the step's ask and pick: %#", (step, draft, box) => {
  expect(stepBoxOf(step, draft)).toMatchObject(box);
});
