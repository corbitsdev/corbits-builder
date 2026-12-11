import { describe, expect, test } from "bun:test";
import {
  choiceOnGone,
  choiceOnTab,
  choiceOnWait,
  coverOf,
  NO_CHOICE,
  type SpaceChoice,
} from "./overlay.ts";

const review = { key: "screen:designer review", shows: "design" };
const closed: SpaceChoice = { kind: "closed", key: review.key };
const opened: SpaceChoice = { kind: "opened" };

describe("coverOf", () => {
  test("with nothing open, the conversation is in sight", () => {
    expect(
      coverOf({
        projectOpen: false,
        space: null,
        choice: NO_CHOICE,
        paneShown: null,
      }),
    ).toEqual({ kind: "chat" });
  });

  test("a screen covers the conversation until the person closes it", () => {
    const base = { projectOpen: false, space: review, paneShown: null };
    expect(coverOf({ ...base, choice: NO_CHOICE })).toEqual({
      kind: "space",
      over: "chat",
    });
    expect(coverOf({ ...base, choice: closed })).toEqual({ kind: "chat" });
  });

  test("closing one screen leaves the next to cover the conversation", () => {
    expect(
      coverOf({
        projectOpen: false,
        space: { key: "screen:other", shows: null },
        choice: closed,
        paneShown: null,
      }),
    ).toEqual({ kind: "space", over: "chat" });
  });

  test("over the project view a screen waits for Open", () => {
    const base = { projectOpen: true, space: review, paneShown: "files" };
    expect(coverOf({ ...base, choice: NO_CHOICE })).toEqual({
      kind: "project",
    });
    expect(coverOf({ ...base, choice: opened })).toEqual({
      kind: "space",
      over: "project",
    });
  });

  test("a screen stands in for the tab it shows more of", () => {
    const base = { projectOpen: true, space: review, paneShown: "design" };
    expect(coverOf({ ...base, choice: NO_CHOICE })).toEqual({
      kind: "space",
      over: "tab",
    });
    expect(coverOf({ ...base, choice: closed })).toEqual({ kind: "project" });
  });
});

describe("choices", () => {
  test("the tab a screen shows more of brings it back after it was closed", () => {
    expect(choiceOnTab(closed, review, "design")).toEqual(NO_CHOICE);
    expect(choiceOnTab(opened, review, "design")).toEqual(opened);
  });

  test("any other tab puts away a screen opened from the box", () => {
    expect(choiceOnTab(opened, review, "files")).toEqual(NO_CHOICE);
    expect(choiceOnTab(closed, review, "files")).toEqual(closed);
  });

  test("a screen that says so opens over the project view as it starts to wait unless the person is writing in it", () => {
    const over = { projectOpen: true, writing: false };
    const opens = { key: review.key, opensOverProject: true };
    expect(choiceOnWait(NO_CHOICE, opens, over)).toEqual(opened);
    expect(choiceOnWait(NO_CHOICE, opens, { ...over, writing: true })).toEqual(
      NO_CHOICE,
    );
    expect(
      choiceOnWait(NO_CHOICE, { ...opens, opensOverProject: false }, over),
    ).toEqual(NO_CHOICE);
  });

  test("a closed screen stays closed after another screen came and went", () => {
    const over = { projectOpen: true, writing: false };
    const question = { key: "screen:question", opensOverProject: false };
    const afterQuestion = choiceOnWait(closed, question, over);
    expect(
      choiceOnWait(
        afterQuestion,
        { key: review.key, opensOverProject: true },
        over,
      ),
    ).toEqual(closed);
  });

  test("with no screen left, an opened one is put away and a closed one stays closed", () => {
    expect(choiceOnGone(opened)).toEqual(NO_CHOICE);
    expect(choiceOnGone(closed)).toEqual(closed);
  });
});
