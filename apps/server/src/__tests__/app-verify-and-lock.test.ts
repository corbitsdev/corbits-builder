import { describe, expect, test } from "bun:test";
import {
  acquireAppWriter,
  activeAppWriter,
  assertAppWriter,
  releaseAppWriter,
} from "../projects/app-verify.ts";
import { coordinatorPrompt, DEFAULT_PERSONA, persona } from "../projects/prompt.ts";
import type { SessionContext } from "../projects/shared.ts";

function makeFakeSession(runningInAppId?: string): SessionContext {
  const runs = runningInAppId
    ? [{ runId: runningInAppId, status: "running", workflow: "coder.build" }]
    : [];
  return {
    project: { data: { runs } },
    inApp: (run: { workflow: string }) => run.workflow === "coder.build",
  } as unknown as SessionContext;
}

describe("Single-writer app/ lock", () => {
  test("blocks a second concurrent inApp writer until the active writer releases", () => {
    const session = makeFakeSession();
    expect(activeAppWriter(session)).toBeUndefined();
    expect(acquireAppWriter(session, "agent-1", "start coder build")).toBeUndefined();
    expect(activeAppWriter(session)).toBe("agent-1");
    const busy = acquireAppWriter(session, "agent-2", "start coder change");
    expect(busy).toContain("agent-1 is already editing app/");
    expect(() => assertAppWriter(session, "agent-2", "start coder change")).toThrow("agent-1 is already editing app/");

    releaseAppWriter(session, "agent-2");
    expect(acquireAppWriter(session, "agent-3", "start coder change")).toContain("agent-1");

    releaseAppWriter(session, "agent-1");
    expect(activeAppWriter(session)).toBeUndefined();
    expect(acquireAppWriter(session, "agent-2", "start coder change")).toBeUndefined();
    releaseAppWriter(session, "agent-2");
  });

  test("falls back to running inApp run in project records when lock map is empty", () => {
    const session = makeFakeSession("agent-running-1");
    expect(activeAppWriter(session)).toBe("agent-running-1");
    expect(acquireAppWriter(session, "agent-2", "start coder change")).toContain("agent-running-1");
  });
});

describe("Coordinator prompt alignment", () => {
  test("removes specialist priming from mechanics while keeping the user-reply ban and single-writer rule", () => {
    const rendered = coordinatorPrompt([]);
    const mechanics = rendered.split("## Working With the Person")[0] ?? "";
    expect(mechanics.toLowerCase()).not.toContain("specialist");
    expect(mechanics).toContain("Run independent research, design, and document tasks in parallel, while running app/ code edits one at a time.");
    expect(rendered).toContain("keep internal Builder terms (such as plugin, specialist, subagent, or CLI commands) out of your replies");
  });

  test("parseRulePersona ignores incidental words like brief or formal and honors explicit key:value rules", () => {
    const incidental = persona()
      .fromRules([
        { id: "r1", rule: "Write the problem brief first.", why: "test" },
        { id: "r2", rule: "Do not be so formal in product copy.", why: "test" },
      ])
      .settings();
    expect(incidental).toEqual(DEFAULT_PERSONA);

    const explicit = persona()
      .fromRules([
        { id: "r3", rule: "personality: direct; verbosity: terse; technical_speak: technical", why: "test" },
      ])
      .settings();
    expect(explicit).toEqual({ personality: "direct", verbosity: "terse", technicalSpeak: "technical" });
  });
});
