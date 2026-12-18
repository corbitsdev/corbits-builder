import { expect, test } from "bun:test";
import { pluginHint } from "@corbits-builder/plugin-host/text";
import {
  preferenceContext,
  resumeMessage,
  withoutResumeContext,
} from "./resume.ts";
import { COORDINATOR } from "../plugins/catalog.ts";
import { preferenceGuidance, resolvePreferences } from "./preferences.ts";

const hinted = (message: string) =>
  message +
  pluginHint([
    {
      name: "Fonts",
      plugin: "fonts",
      action: "pick",
      description: "Pick the fonts.",
    } as Parameters<typeof pluginHint>[0][number],
  ]);

test("a first message's preference context covers every questions mode and strips back to the person's words", () => {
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
    const context = preferenceContext(
      preferenceGuidance(resolvePreferences({ questions }), {
        preferences: COORDINATOR.preferences ?? [],
      }),
    );
    expect(context).toContain(expected);
    const delivered = resumeMessage(context, "Build a weather app");
    expect(withoutResumeContext(delivered)).toBe("Build a weather app");
    expect(
      withoutResumeContext(resumeMessage(context, hinted("the font is ugly"))),
    ).toBe("the font is ugly");
  }
});

test("no guidance holds no context, and the message goes as written", () => {
  expect(preferenceContext([])).toBeUndefined();
  expect(resumeMessage(undefined, "Hello")).toBe("Hello");
  expect(withoutResumeContext("Hello")).toBe("Hello");
});
