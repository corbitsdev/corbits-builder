import { describe, expect, mock, test } from "bun:test";
import { stops, submit, type SendTo } from "./box-submit.ts";

const nowhere = (): SendTo => ({
  files: false,
  comments: null,
  shell: undefined,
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

  test("the shell's question takes the text before a screen or the comments", () => {
    const comments = mock((_words?: string) => {});
    const offer = screen(false);
    const to = { ...nowhere(), comments, screen: offer, shell: () => true };
    expect(submit("yes", to)).toBe("shell");
    expect(offer.take).not.toHaveBeenCalled();
    expect(comments).not.toHaveBeenCalled();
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
    const shell = mock(() => true);
    const offer = screen(true);
    const to = { ...nowhere(), files: true, comments, shell, screen: offer };
    expect(submit("", to)).toBe("message");
    expect(comments).not.toHaveBeenCalled();
    expect(shell).not.toHaveBeenCalled();
    expect(offer.take).not.toHaveBeenCalled();
  });
});

describe("stops", () => {
  const work = { working: true, stoppable: true, typed: false };
  test.each([
    ["Stop while work runs and nothing waits to go", work, undefined, true],
    ["Stop while a screen takes only words", work, screen(false), true],
    [
      "Send with no work running",
      { ...work, working: false },
      undefined,
      false,
    ],
    [
      "Send where work cannot be stopped",
      { ...work, stoppable: false },
      undefined,
      false,
    ],
    ["Send once words are typed", { ...work, typed: true }, undefined, false],
    ["Send while a screen's pick goes alone", work, screen(true), false],
  ])("%s", (_, state, offer, stopping) => {
    expect(stops({ ...state, screen: offer })).toBe(stopping);
  });
});
