import { expect, mock, test } from "bun:test";
import type { Comments } from "@corbits-builder/plugin-ui/comments";
import type { DesignOverrides } from "../aesthetic/schema.ts";
import type { Draft } from "./guided.ts";
import { scorecardComments, type Part } from "./steps.tsx";

const pin = (id: string, text: string) => ({
  id,
  target: "friendly-authority",
  label: "Rounded corners",
  at: { x: 0.5, y: 0.5 },
  text,
});

const NEW_PIN: Comments["writing"] = {
  kind: "new",
  pin: {
    id: "3",
    target: "playful-serious",
    label: "Bold type",
    at: { x: 0.2, y: 0.2 },
  },
  words: "Half writ",
};

function scorecardWith(comments: DesignOverrides["comments"]) {
  let draft: Draft = {
    step: "scorecard",
    overrides: { inspiration: [], comments },
  };
  const setDraft = mock((change: Draft) => {
    draft = { ...draft, ...change };
  });
  const part: Part = {
    draft,
    setDraft,
    submit: async () => true,
    submitting: false,
  };
  const chip = scorecardComments({ ...part, step: "scorecard" });
  return { chip, saved: () => draft.overrides?.comments };
}

test("the scorecard counts its saved comments, not the one being written", () => {
  const { chip } = scorecardWith({
    comments: [pin("1", "Softer"), pin("2", "Darker")],
    writing: NEW_PIN,
  });
  expect(chip?.count).toBe(2);
});

test("a scorecard with nothing saved shows no comments chip", () => {
  const { chip } = scorecardWith({ comments: [], writing: NEW_PIN });
  expect(chip).toBeUndefined();
});

test("Show opens the first saved comment", () => {
  const { chip, saved } = scorecardWith({
    comments: [pin("1", "Softer"), pin("2", "Darker")],
    writing: null,
  });
  chip?.onShow();
  expect(saved()?.writing).toEqual({ kind: "open", id: "1", words: "Softer" });
});

test("Remove clears the saved comments and keeps a new one being written", () => {
  const { chip, saved } = scorecardWith({
    comments: [pin("1", "Softer"), pin("2", "Darker")],
    writing: NEW_PIN,
  });
  chip?.onRemove();
  expect(saved()).toEqual({ comments: [], writing: NEW_PIN });
});

test("Remove closes a saved comment that was open", () => {
  const { chip, saved } = scorecardWith({
    comments: [pin("1", "Softer")],
    writing: { kind: "open", id: "1", words: "Softer still" },
  });
  chip?.onRemove();
  expect(saved()).toEqual({ comments: [], writing: null });
});
