import { describe, expect, mock, test } from "bun:test";
import {
  composerAction,
  submit,
  type ComposerBox,
  type SendTo,
} from "./box-submit.ts";

const nowhere = (): SendTo => ({
  files: false,
  comments: null,
  screen: undefined,
  message: mock(() => {}),
});

const screen = (alone: boolean, took = true) => ({
  take: mock((_words: string) => took),
  alone,
});

describe("submit", () => {
  test("words with nothing else waiting go to the coordinator", () => {
    const to = nowhere();
    expect(submit("hello", to)).toBe("message");
    expect(to.message).toHaveBeenCalledTimes(1);
  });

  test("with nothing typed, Send sends the comments on their own", () => {
    const comments = mock((_words?: string) => {});
    expect(submit("  ", { ...nowhere(), comments })).toBe("comments");
    expect(comments).toHaveBeenCalledWith();
  });

  test("a screen in the box takes the words with its pick", () => {
    const offer = screen(false);
    expect(submit(" blue ", { ...nowhere(), screen: offer })).toBe("screen");
    expect(offer.take).toHaveBeenCalledWith("blue");
  });

  test("with nothing typed, a screen takes Send only when it sends something alone", () => {
    const wordsOnly = screen(false);
    expect(submit("", { ...nowhere(), screen: wordsOnly })).toBe("message");
    expect(wordsOnly.take).not.toHaveBeenCalled();
    const alone = screen(true);
    expect(submit("", { ...nowhere(), screen: alone })).toBe("screen");
    expect(alone.take).toHaveBeenCalledWith("");
  });

  test("words a screen turns down go out with the comments", () => {
    const comments = mock((_words?: string) => {});
    const to = { ...nowhere(), comments, screen: screen(false, false) };
    expect(submit("fix these", to)).toBe("comments");
    expect(comments).toHaveBeenCalledWith("fix these");
  });

  test("with files attached, everything goes as one message", () => {
    const comments = mock((_words?: string) => {});
    const offer = screen(true);
    const to = { ...nowhere(), files: true, comments, screen: offer };
    expect(submit("", to)).toBe("message");
    expect(comments).not.toHaveBeenCalled();
    expect(offer.take).not.toHaveBeenCalled();
  });
});

const working: ComposerBox = {
  needsProvider: false,
  typed: false,
  commentsReady: false,
  label: null,
  working: true,
  stoppable: true,
  screenAlone: false,
};

const everyBox = Array.from({ length: 2 ** 7 }, (_, index): ComposerBox => {
  const on = (flag: number) => Math.floor(index / 2 ** flag) % 2 === 1;
  return {
    needsProvider: on(0),
    typed: on(1),
    commentsReady: on(2),
    label: on(3) ? "Make changes" : null,
    working: on(4),
    stoppable: on(5),
    screenAlone: on(6),
  };
});

describe("composerAction", () => {
  test.each<[string, Partial<ComposerBox>, ReturnType<typeof composerAction>]>([
    [
      "a card's buttons stay while work runs, and Stop stands only without them",
      {},
      { kind: "card_or_stop", showCardActions: true, submitMode: "stop" },
    ],
    [
      "Send with no work running",
      { working: false },
      { kind: "card_or_send", showCardActions: true, submitMode: "send" },
    ],
    [
      "Send where work cannot be stopped",
      { stoppable: false },
      { kind: "card_or_send", showCardActions: true, submitMode: "send" },
    ],
    [
      "Send while a screen's pick goes alone",
      { screenAlone: true },
      { kind: "card_or_send", showCardActions: true, submitMode: "send" },
    ],
    [
      "words typed while work runs take Send over a card's buttons",
      { typed: true },
      { kind: "typed", showCardActions: false, submitMode: "send" },
    ],
    [
      "ready comments that Send names take it while work runs",
      { commentsReady: true, label: "Make changes" },
      { kind: "comments", showCardActions: false, submitMode: "send" },
    ],
    [
      "a screen that names Send takes it over a card's buttons",
      { working: false, screenAlone: true, label: "Make changes" },
      { kind: "comments", showCardActions: false, submitMode: "send" },
    ],
    [
      "ready comments Send does not name leave a card's buttons and Stop",
      { commentsReady: true },
      { kind: "card_or_stop", showCardActions: true, submitMode: "stop" },
    ],
    [
      "a missing provider comes before everything",
      { needsProvider: true, typed: true, commentsReady: true, label: "Send" },
      { kind: "enable_ai", showCardActions: false, submitMode: "none" },
    ],
  ])("%s", (_, box, action) => {
    expect(composerAction({ ...working, ...box })).toEqual(action);
  });

  test("across every box, only words, a named Send or a missing provider hide a card's buttons", () => {
    const hiding = everyBox.filter(
      (box) => !composerAction(box).showCardActions,
    );
    expect(hiding).toEqual(
      everyBox.filter(
        (box) =>
          box.needsProvider ||
          box.typed ||
          ((box.commentsReady || box.screenAlone) && box.label !== null),
      ),
    );
  });

  test("across every box, Stop stands only where a card's buttons may, over stoppable work", () => {
    const stopping = everyBox.filter(
      (box) => composerAction(box).submitMode === "stop",
    );
    expect(stopping).toEqual(
      everyBox.filter(
        (box) =>
          composerAction(box).showCardActions &&
          box.working &&
          box.stoppable &&
          !box.screenAlone,
      ),
    );
  });
});
