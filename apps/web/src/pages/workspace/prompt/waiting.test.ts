import { describe, expect, test } from "bun:test";
import { waitingRooms as rooms } from "./sample-projects.testing.ts";
import { spaceScreens, waitingOn, type Waiting } from "./waiting.ts";

const keys = (waiting: readonly Waiting[]) => waiting.map(({ key }) => key);

describe("what waits on the person", () => {
  test("nothing waits in a quiet project", () => {
    const waiting = waitingOn(rooms.quiet);
    expect(waiting).toEqual([]);
    expect(spaceScreens(waiting)).toEqual([]);
  });

  test("the coordinator's question waits", () => {
    const waiting = waitingOn(rooms.asking);
    expect(waiting).toEqual([
      { kind: "question", key: "question:orders", questionId: "orders" },
    ]);
  });

  test("a question drawn by a plugin's screen waits in the space, before a plugin's own screen", () => {
    const waiting = waitingOn(rooms.screens);
    expect(keys(waiting)).toEqual(["screen:fonts", "screen:tester notes"]);
    expect(spaceScreens(waiting).map((screen) => screen.from)).toEqual([
      "question",
      "plugin",
    ]);
    expect(spaceScreens(waiting)[0]).toMatchObject({
      questionId: "fonts",
      title: "Pick the fonts",
    });
  });

  test("a plugin's own screen waits with no question open", () => {
    expect(spaceScreens(waitingOn(rooms.pluginScreen))).toEqual([
      {
        kind: "screen",
        key: "screen:tester notes",
        from: "plugin",
        plugin: "tester",
        action: "notes",
        title: "Notes for the tester",
      },
    ]);
  });

  test("everything at once: question before plugin screens", () => {
    const waiting = waitingOn(rooms.everything);
    expect(waiting.map(({ kind }) => kind)).toEqual(["question", "screen"]);
    expect(keys(spaceScreens(waiting))).toEqual(["screen:tester notes"]);
  });
});
