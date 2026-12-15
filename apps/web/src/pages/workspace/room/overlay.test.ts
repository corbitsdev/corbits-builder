import { describe, expect, test } from "bun:test";
import {
  choiceOnGone,
  choiceOnTab,
  choiceOnWait,
  coverOf,
  NO_CHOICE,
  type SpaceScreen,
} from "./overlay.ts";

const LOOK_SCREEN: SpaceScreen = {
  key: "question:q-look",
  shows: null,
  opensOverProject: true,
};

const DESIGN_REVIEW_SCREEN: SpaceScreen = {
  key: "question:q-review",
  shows: "design",
  opensOverProject: false,
};

describe("room overlay transitions", () => {
  test("auto-surfaces opensOverProject screens on arrival over an open project unless writing or closed", () => {
    const opened = choiceOnWait(
      NO_CHOICE,
      { key: LOOK_SCREEN.key, opensOverProject: true },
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
      { key: LOOK_SCREEN.key, opensOverProject: true },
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
        { key: LOOK_SCREEN.key, opensOverProject: true },
        { projectOpen: true, writing: false },
      ),
    ).toEqual(closed);
  });

  test("clicking a sidebar document tab while an opensOverProject screen waits reveals the document", () => {
    const opened = choiceOnWait(
      NO_CHOICE,
      { key: LOOK_SCREEN.key, opensOverProject: true },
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

    expect(choiceOnGone({ kind: "opened" })).toEqual(NO_CHOICE);
  });
});
