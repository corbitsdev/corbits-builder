import { describe, expect, test } from "bun:test";
import {
  choiceOnStopWriting,
  choiceOnTab,
  choiceOnWait,
  coverOf,
  NO_CHOICE,
  screenShowsTab,
  type SpaceScreen,
} from "./overlay.ts";

const LOOK_SCREEN: SpaceScreen = {
  key: "question:q-look",
  shows: null,
};

const DESIGN_REVIEW_SCREEN: SpaceScreen = {
  key: "question:q-review",
  shows: "design",
};

describe("room overlay transitions", () => {
  test("auto-surfaces full-page screens on arrival over an open project unless writing or closed", () => {
    const opened = choiceOnWait(
      NO_CHOICE,
      { key: LOOK_SCREEN.key },
      { projectOpen: true, writing: false },
    );
    expect(opened).toEqual({ kind: "opened" });
    expect(
      coverOf({
        projectOpen: true,
        space: LOOK_SCREEN,
        choice: opened,
        paneShown: "problem_brief",
      }),
    ).toEqual({ kind: "space", over: "project" });

    // Active comment drafting is never covered on arrival.
    const whileWriting = choiceOnWait(
      NO_CHOICE,
      { key: LOOK_SCREEN.key },
      { projectOpen: true, writing: true },
    );
    expect(whileWriting).toEqual(NO_CHOICE);
    expect(
      coverOf({
        projectOpen: true,
        space: LOOK_SCREEN,
        choice: whileWriting,
        paneShown: "problem_brief",
      }),
    ).toEqual({ kind: "project" });

    // A screen the person already closed stays closed.
    const closed = { kind: "closed" as const, key: LOOK_SCREEN.key };
    expect(
      choiceOnWait(
        closed,
        { key: LOOK_SCREEN.key },
        { projectOpen: true, writing: false },
      ),
    ).toEqual(closed);
  });

  test("clicking a sidebar document tab while a waiting screen covers the project reveals the document", () => {
    const opened = choiceOnWait(
      NO_CHOICE,
      { key: LOOK_SCREEN.key },
      { projectOpen: true, writing: false },
    );
    const afterTabClick = choiceOnTab(opened, LOOK_SCREEN, "problem_brief");
    expect(afterTabClick).toEqual(NO_CHOICE);
    expect(
      coverOf({
        projectOpen: true,
        space: LOOK_SCREEN,
        choice: afterTabClick,
        paneShown: "problem_brief",
      }),
    ).toEqual({ kind: "project" });
  });

  test("over chat and when standing in for its own tab, a screen shows unless closed", () => {
    expect(
      coverOf({
        projectOpen: false,
        space: LOOK_SCREEN,
        choice: NO_CHOICE,
        paneShown: null,
      }),
    ).toEqual({ kind: "space", over: "chat" });

    expect(
      coverOf({
        projectOpen: true,
        space: DESIGN_REVIEW_SCREEN,
        choice: NO_CHOICE,
        paneShown: "design",
      }),
    ).toEqual({ kind: "space", over: "tab" });

    expect(
      coverOf({
        projectOpen: true,
        space: { ...DESIGN_REVIEW_SCREEN, shows: "design_option" },
        choice: NO_CHOICE,
        paneShown: "design_option",
      }),
    ).toEqual({ kind: "space", over: "tab" });
  });

  test("screenShowsTab prefers newer redesign design_option over stale approved design", () => {
    expect(
      screenShowsTab("design", [
        { id: "problem_brief" },
        { id: "design" },
        { id: "design_option" },
      ]),
    ).toBe("design_option");

    expect(
      screenShowsTab("design", [
        { id: "design" },
        { id: "design_option:opt-1" },
        { id: "design_option:opt-2" },
      ]),
    ).toBe("design_option:opt-2");

    expect(screenShowsTab("design", [{ id: "design" }])).toBe("design");
    expect(screenShowsTab("problem_brief", [{ id: "problem_brief" }])).toBe(
      "problem_brief",
    );
  });

  test("choiceOnStopWriting latches NO_CHOICE for a waiting screen so blur never hijacks the pane", () => {
    const initial = { key: null, choice: NO_CHOICE };
    const afterBlur = choiceOnStopWriting(initial, LOOK_SCREEN, true);
    expect(afterBlur).toEqual({ key: LOOK_SCREEN.key, choice: NO_CHOICE });

    // An explicit user choice for the same screen is preserved.
    const opened = {
      key: LOOK_SCREEN.key,
      choice: { kind: "opened" as const },
    };
    expect(choiceOnStopWriting(opened, LOOK_SCREEN, true)).toBe(opened);

    // Stopping writing without a waiting screen leaves user choice unchanged.
    expect(choiceOnStopWriting(initial, null, true)).toBe(initial);
    expect(choiceOnStopWriting(initial, LOOK_SCREEN, false)).toBe(initial);
  });
});
