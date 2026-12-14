import { describe, expect, test } from "bun:test";
import { wording } from "../../../config.ts";
import { composerPlaceholder } from "./composer-placeholder.ts";

const idle = { thinking: false, app: "stopped" as const };

describe("composer placeholder", () => {
  test("open questions use screenReply when set, otherwise the questions placeholder", () => {
    expect(
      composerPlaceholder({
        questionsOpen: true,
        screenReply: "Pick a palette or describe one…",
        facts: { thinking: true, app: "running" },
        nothingFiled: true,
      }),
    ).toBe("Pick a palette or describe one…");
    expect(
      composerPlaceholder({
        questionsOpen: true,
        screenReply: undefined,
        facts: idle,
        nothingFiled: false,
      }),
    ).toBe(wording.questions.composerPlaceholder);
  });

  test("thinking beats app state and empty project", () => {
    expect(
      composerPlaceholder({
        questionsOpen: false,
        screenReply: undefined,
        facts: { thinking: true, app: "running" },
        nothingFiled: true,
      }),
    ).toBe(wording.composer.reply);
  });

  test("running app asks what to change, failed app asks what to fix, empty project asks what you are making", () => {
    expect(
      composerPlaceholder({
        questionsOpen: false,
        screenReply: undefined,
        facts: { thinking: false, app: "running" },
        nothingFiled: true,
      }),
    ).toBe(wording.composer.change);
    expect(
      composerPlaceholder({
        questionsOpen: false,
        screenReply: undefined,
        facts: { thinking: false, app: "failed" },
        nothingFiled: true,
      }),
    ).toBe(wording.composer.fix);
    expect(
      composerPlaceholder({
        questionsOpen: false,
        screenReply: undefined,
        facts: idle,
        nothingFiled: true,
      }),
    ).toBe(wording.composer.making);
    expect(
      composerPlaceholder({
        questionsOpen: false,
        screenReply: undefined,
        facts: idle,
        nothingFiled: false,
      }),
    ).toBe(wording.composer.reply);
  });
});
