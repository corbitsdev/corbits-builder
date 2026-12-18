import { describe, expect, mock, test } from "bun:test";
import {
  cardOwnsApproval,
  composerAction,
  filesGoToChat,
  submit,
  submitScreen,
  type ComposerAction,
  type ComposerBox,
  type ComposerDraft,
  type SendTo,
} from "./box-submit.ts";

const working: ComposerBox = {
  needsProvider: false,
  typed: false,
  commentsReady: false,
  label: null,
  working: true,
  stoppable: true,
  screenAlone: false,
};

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

  test("a screen takes files with nothing typed, and what it turns down is a message, never comments", () => {
    const comments = mock((_words?: string) => {});
    const to = { ...nowhere(), files: true, comments };
    const offer = screen(false);
    expect(submit("", { ...to, screen: offer })).toBe("screen");
    expect(offer.take).toHaveBeenCalledWith("");
    expect(submit("", { ...to, screen: screen(true, false) })).toBe("message");
    expect(submit("fix these", to)).toBe("message");
    expect(comments).not.toHaveBeenCalled();
  });
});

describe("filesGoToChat", () => {
  test("attached files go to chat unless typed words reply to a question card", () => {
    expect(filesGoToChat(true, "", false)).toBe(true);
    expect(filesGoToChat(true, "our logo", false)).toBe(true);
    expect(filesGoToChat(true, "", true)).toBe(true);
    expect(filesGoToChat(true, "like this", true)).toBe(false);
    expect(filesGoToChat(false, "hello", true)).toBe(false);
  });
});

describe("submitScreen", () => {
  test("passes trimmed words to a ready screen offer", () => {
    const offer = screen(false, true);
    expect(
      submitScreen("  warm editorial  ", { files: false, screen: offer }),
    ).toBe(true);
    expect(offer.take).toHaveBeenCalledWith("warm editorial");
  });

  test("returns false without side effects when an unready screen rejects typed words", () => {
    const offer = screen(true, false);
    expect(
      submitScreen("warm editorial", { files: false, screen: offer }),
    ).toBe(false);
    expect(offer.take).toHaveBeenCalledWith("warm editorial");
  });

  test("takes files with empty words, and skips when empty words have no files and cannot go alone", () => {
    const withFiles = screen(false, true);
    expect(submitScreen("   ", { files: true, screen: withFiles })).toBe(true);
    expect(withFiles.take).toHaveBeenCalledWith("");

    const wordsOnly = screen(false, true);
    expect(submitScreen("   ", { files: false, screen: wordsOnly })).toBe(
      false,
    );
    expect(wordsOnly.take).not.toHaveBeenCalled();
  });
});

describe("composerAction", () => {
  test.each<[string, Partial<ComposerBox>, ComposerAction]>([
    [
      "a card's buttons stay while work runs, and Stop stands only without them",
      {},
      { showCardActions: true, stops: true },
    ],
    [
      "Send with no work running",
      { working: false },
      { showCardActions: true, stops: false },
    ],
    [
      "Send where work cannot be stopped",
      { stoppable: false },
      { showCardActions: true, stops: false },
    ],
    [
      "Send while a screen's pick goes alone",
      { screenAlone: true },
      { showCardActions: true, stops: false },
    ],
    [
      "words typed while work runs take Send over a card's buttons",
      { typed: true },
      { showCardActions: false, stops: false },
    ],
    [
      "ready comments that Send names take it while work runs",
      { commentsReady: true, label: "Make changes" },
      { showCardActions: false, stops: false },
    ],
    [
      "a screen that names Send takes it over a card's buttons",
      { working: false, screenAlone: true, label: "Make changes" },
      { showCardActions: false, stops: false },
    ],
    [
      "ready comments Send does not name leave a card's buttons and Stop",
      { commentsReady: true },
      { showCardActions: true, stops: true },
    ],
    [
      "a missing provider leaves neither, even while work runs",
      { needsProvider: true },
      { showCardActions: false, stops: false },
    ],
  ])("%s", (_, box, action) => {
    expect(composerAction({ ...working, ...box })).toEqual(action);
  });
});

describe("cardOwnsApproval", () => {
  const empty: ComposerDraft = {
    needsProvider: false,
    text: "",
    attachments: { files: [] },
    sendLabel: null,
  };

  test.each<[string, Partial<ComposerDraft>, boolean]>([
    ["an empty box leaves Approve to the card", {}, true],
    ["typed words keep the reader's Approve", { text: "tighten it" }, false],
    [
      "an attachment-only draft keeps the reader's Approve",
      { attachments: { files: [{}] } },
      false,
    ],
    [
      "a comment draft keeps the reader's Approve",
      { comments: 2, onSendComments: () => {} },
      false,
    ],
    [
      "a missing provider keeps the reader's Approve",
      { needsProvider: true },
      false,
    ],
  ])("%s", (_, override, owns) => {
    expect(cardOwnsApproval({ ...empty, ...override }, undefined)).toBe(owns);
  });
});
