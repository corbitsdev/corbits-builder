import { expect, test } from "bun:test";
import {
  HANDOFF_OPENING,
  resumeContext,
  resumeMessage,
  withoutResumeContext,
} from "./resume.ts";
import { preferenceGuidance, resolvePreferences } from "./preferences.ts";
import { withPluginHint } from "../plugins/tools.ts";
import { COORDINATOR } from "../workflows/coordinator-role.ts";

// The hub mails the handoff note as the person so the replacement coordinator acts on it; shown in
// the conversation, it would read as something the person said.
test("the hub's handoff note never shows as the person's message", () => {
  const context = resumeContext({
    turns: [{ role: "person", text: "Build a weather app", at: 1 }],
    questions: [],
    awaiting: [],
    withApp: false,
  });
  expect(withoutResumeContext(HANDOFF_OPENING)).toBeUndefined();
  expect(
    withoutResumeContext(resumeMessage(context, HANDOFF_OPENING)),
  ).toBeUndefined();
  expect(withoutResumeContext(resumeMessage(context, "Go ahead"))).toBe(
    "Go ahead",
  );
});

test("a resumed message with a plugin hint shows only the person's words", () => {
  const context = resumeContext({
    turns: [{ role: "person", text: "Build a weather app", at: 1 }],
    questions: [],
    awaiting: [],
    withApp: false,
  });
  const delivered = resumeMessage(
    context,
    withPluginHint("fields", "the font is ugly", {}),
  );
  expect(delivered).toContain("Builder's note");
  expect(withoutResumeContext(delivered)).toBe("the font is ugly");
});

test("a long answer to one earlier question does not cut off the next", () => {
  const context = resumeContext({
    turns: [],
    questions: [
      {
        signalName: "asked",
        at: 1,
        asked: {
          questions: [
            {
              id: "who",
              header: "Audience",
              question: "Who signs up on it?",
              options: [],
              multiple: false,
              custom: true,
            },
            {
              id: "when",
              header: "Shifts",
              question: "When are the shifts?",
              options: [],
              multiple: false,
              custom: true,
            },
          ],
        },
        status: "answered",
        answer: { answers: { who: ["x".repeat(3_000)], when: ["Mornings"] } },
      },
    ],
    awaiting: [],
    withApp: false,
  });
  expect(context).toContain(
    "You asked: When are the shifts? / Person answered: Mornings",
  );
});

test("turn-1 preference context covers every questions mode and strips back to the person's message", () => {
  const cases = [
    {
      questions: "every_decision",
      expected:
        "Questions: Every decision. Walk through each open decision with the person, one at a time.",
    },
    {
      questions: "essentials",
      expected:
        "Questions: Only essentials. Ask only what you cannot reasonably decide, and record the rest as assumptions they can correct.",
    },
    {
      questions: "decide_for_me",
      expected:
        "Questions: Decide for me. The person has handed you the decisions: ask nothing, make the calls, and record them as assumptions they can correct.",
    },
  ] as const;

  for (const { questions, expected } of cases) {
    const guidance = preferenceGuidance(
      resolvePreferences({ questions }),
      COORDINATOR,
    );
    const context = resumeContext({
      turns: [],
      questions: [],
      awaiting: [],
      withApp: false,
      preferenceGuidance: guidance,
    });
    expect(context).toBeDefined();
    expect(context).not.toContain("continues from an earlier session");
    expect(context).toContain(expected);
    const delivered = resumeMessage(context, "Build a weather app");
    expect(withoutResumeContext(delivered)).toBe("Build a weather app");
    const withHint = resumeMessage(
      context,
      withPluginHint("fields", "the font is ugly", {}),
    );
    expect(withoutResumeContext(withHint)).toBe("the font is ugly");
  }
});

test("resumed context includes standing preference guidance alongside earlier turns", () => {
  const guidance = preferenceGuidance(
    resolvePreferences({ questions: "every_decision" }),
    COORDINATOR,
  );
  const context = resumeContext({
    turns: [{ role: "person", text: "Build a weather app", at: 1 }],
    questions: [],
    awaiting: [],
    withApp: false,
    preferenceGuidance: guidance,
  });
  expect(context).toContain("continues from an earlier session");
  expect(context).toContain("Questions: Every decision.");
  expect(context).toContain("Person: Build a weather app");
  expect(withoutResumeContext(resumeMessage(context, "Add radar"))).toBe(
    "Add radar",
  );
});

test("empty state with no preference guidance produces no held context", () => {
  expect(
    resumeContext({
      turns: [],
      questions: [],
      awaiting: [],
      withApp: false,
      preferenceGuidance: [],
    }),
  ).toBeUndefined();
});
