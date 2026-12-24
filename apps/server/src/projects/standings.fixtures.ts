import type { PlanViewStep } from "@corbits-builder/schemas/plan";
import type { ProjectRecord } from "../db/store.ts";
import type { Heard, ProjectData, Question } from "./project-types.ts";

export const record = (
  projectId: string,
  title = projectId,
  tenantId = "t",
): ProjectRecord => ({
  projectId,
  tenantId,
  title,
  status: "active",
  shippedAt: null,
  profile: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
});

/** A question with one prompt. */
export const question = (
  text: string,
  options: { label: string; description: string }[] = [],
): Question => ({
  id: "q1",
  asked: {
    questions: [
      {
        id: "p1",
        question: text,
        header: "Colour",
        options,
        multiple: false,
        custom: true,
      },
    ],
  },
});

/** The members of a session that Standings reads. */
export function fake() {
  const listeners = new Set<(heard: Heard) => void>();
  const data: ProjectData = {
    plan: null,
    artifacts: [],
    values: {},
    following: [],
    runs: [],
    rules: [],
  };
  const now = {
    questions: [] as Question[],
    steps: [] as PlanViewStep[],
    working: false,
    stops: 0,
    reply: "",
  };
  const session = {
    project: {
      data,
      openQuestions: () => now.questions,
      history: () =>
        now.reply === ""
          ? []
          : [{ type: "message", from: "builder", text: now.reply }],
      working: () => now.working,
      subscribe: (listener: (heard: Heard) => void) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
    },
    planSteps: () => now.steps,
    get stopEpoch() {
      return now.stops;
    },
    isStopping: false,
    facts: () => ({ approvalGates: { design: false, build: false } }),
  };
  const hear = (type: "records.changed" | "message.delta") => {
    for (const listener of listeners)
      listener({
        run: type === "message.delta" ? { type, delta: {} } : { type },
      });
  };
  const values = () => ({
    data,
    questions: now.questions,
    steps: now.steps,
    approvalGates: session.facts().approvalGates,
  });
  return { now, data, session, values, hear };
}
