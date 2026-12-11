import { describe, expect, test } from "bun:test";
import { wording } from "../../../config.ts";
import { composerPlaceholder } from "./composer-placeholder.ts";
import type { RoomStatusFacts } from "./room-status.ts";

type Facts = Pick<RoomStatusFacts, "thinking" | "working" | "failed" | "app">;

type PlaceholderInput = {
  approvalOpen?: boolean;
  questionsOpen?: boolean;
  screenReply?: string;
  nothingFiled?: boolean;
  facts?: Partial<Facts>;
};

const atWork = (doing: string) => ({ runId: `run:${doing}`, doing });
const failure = (doing: string) => ({ doing, endedAt: 1 });

const CUSTOM_SCREEN_REPLY = "custom-screen-reply";

const CASES: readonly {
  name: string;
  input: PlaceholderInput;
  expected: string;
}[] = [
  {
    name: "approval beats questions, active work, failure, and empty project",
    input: {
      approvalOpen: true,
      questionsOpen: true,
      nothingFiled: true,
      facts: {
        working: [atWork("build")],
        app: "failed",
        failed: [failure("build")],
      },
    },
    expected: wording.approval.composerPlaceholder,
  },
  {
    name: "open questions beat active work",
    input: {
      questionsOpen: true,
      facts: { working: [atWork("build")] },
    },
    expected: wording.questions.composerPlaceholder,
  },
  {
    name: "open questions use screenReply when provided",
    input: {
      questionsOpen: true,
      screenReply: CUSTOM_SCREEN_REPLY,
      facts: { working: [atWork("build")] },
    },
    expected: CUSTOM_SCREEN_REPLY,
  },
  {
    name: "active specialist work beats running app and failure",
    input: {
      facts: {
        working: [atWork("brief")],
        app: "running",
        failed: [failure("build")],
      },
    },
    expected: wording.composer.reply,
  },
  {
    name: "coordinator thinking beats running app",
    input: {
      facts: { thinking: true, app: "running" },
    },
    expected: wording.composer.reply,
  },
  {
    name: "running app beats failure and empty project",
    input: {
      nothingFiled: true,
      facts: { app: "running", failed: [failure("brief")] },
    },
    expected: wording.composer.change,
  },
  {
    name: "failed app beats empty project",
    input: {
      nothingFiled: true,
      facts: { app: "failed" },
    },
    expected: wording.composer.fix,
  },
  {
    name: "failed specialist beats empty project",
    input: {
      nothingFiled: true,
      facts: { app: "stopped", failed: [failure("concepts")] },
    },
    expected: wording.composer.fix,
  },
  {
    name: "empty project beats fallback",
    input: { nothingFiled: true },
    expected: wording.composer.making,
  },
  {
    name: "fallback asks for a reply",
    input: { facts: { app: "stopped" } },
    expected: wording.composer.reply,
  },
];

function placeholder(input: PlaceholderInput): string {
  return composerPlaceholder({
    approvalOpen: input.approvalOpen ?? false,
    questionsOpen: input.questionsOpen ?? false,
    screenReply: input.screenReply,
    nothingFiled: input.nothingFiled ?? false,
    facts: {
      thinking: false,
      working: [],
      failed: [],
      app: null,
      ...input.facts,
    },
  });
}

describe("composerPlaceholder", () => {
  test.each(CASES)("$name", ({ input, expected }) => {
    expect(placeholder(input)).toBe(expected);
  });
});
