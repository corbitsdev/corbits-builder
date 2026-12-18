import type { ProjectRead } from "./definitions.ts";

/**
 * A project as a surface's state or an intent reads it, holding nothing but what a test gives: no
 * values, facts, plan, runs, artifacts or offered plans, and an idle coordinator that never settled.
 */
export function fakeProjectRead(given: Partial<ProjectRead> = {}): ProjectRead {
  return {
    value: () => null,
    setting: () => undefined,
    facts: new Set(),
    plan: [],
    planned: [],
    now: Date.parse("2026-01-01T00:00:00.000Z"),
    coordinator: { working: false },
    runs: [],
    artifacts: [],
    asking: [],
    plans: () => [],
    ...given,
  };
}
