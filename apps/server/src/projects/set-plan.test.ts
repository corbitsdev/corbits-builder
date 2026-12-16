import { expect, test } from "bun:test";
import {
  handleSetPlanAnswer,
  PLAN_CHANGE_APPROVE_LABEL,
  setPlanCommand,
} from "../coordinator/command-handlers.ts";
import { CATALOG } from "../plugins/catalog.ts";
import { planFor } from "./plan.ts";
import type { Change, ProjectData, Question } from "./project-types.ts";

async function openWebAppPlan() {
  let data: ProjectData = {
    plan: null,
    following: [],
    artifacts: [],
    runs: [],
    rules: [],
    values: {},
  };
  const asked: Omit<Question, "id">[] = [];
  const session = {
    catalog: CATALOG,
    project: {
      get data() {
        return data;
      },
      ask: async (question: Omit<Question, "id">) => {
        asked.push(question);
        return { ...question, id: "q-1" };
      },
      record: async (change: Change) => {
        if (change.type === "plan.saved") data = { ...data, plan: change.plan };
        if (change.type === "following.set")
          data = { ...data, following: change.handles };
      },
    },
    planSteps: () => planFor(CATALOG, data, { open: [], answered: [] }),
  };
  await setPlanCommand(session, { plan: "build-web-app" });

  const stepFor = (action: string) =>
    data.plan?.steps.find((step) => "action" in step && step.action === action);
  const updateStep = (
    action: string,
    patch: (
      step: NonNullable<ProjectData["plan"]>["steps"][number],
    ) => Record<string, unknown>,
  ) =>
    setPlanCommand(session, {
      steps: data.plan?.steps.map((step) =>
        step === stepFor(action) ? patch(step) : step,
      ),
    });
  return { asked, data: () => data, session, stepFor, updateStep };
}

test("set_plan skips an optional step at once unless its screen has a Skip control, and confirms a required one", async () => {
  const { asked, stepFor, updateStep } = await openWebAppPlan();
  const skip = (action: string) =>
    updateStep(action, (step) => ({
      ...step,
      skipped: { why: "Single-screen app." },
    }));

  const signOff = await skip("sign-off");
  expect(signOff.isError).toBe(true);
  expect(signOff.content).toContain(
    "builder execute stakeholder-approvals sign-off",
  );
  expect(stepFor("sign-off")?.skipped).toBeUndefined();

  const layout = await skip("decide-layout");
  expect(layout.isError).toBeUndefined();
  expect(asked).toHaveLength(0);
  expect(stepFor("decide-layout")?.skipped?.why).toBe("Single-screen app.");

  const look = await skip("design-application");
  expect(look.data).toEqual({ card: "q-1", status: "pending_approval" });
  expect(asked).toHaveLength(1);
  expect(stepFor("design-application")?.skipped).toBeUndefined();
});

test("set_plan confirmation card surfaces both replace and skip when a required step is replaced and skipped together", async () => {
  const { asked, data, session, stepFor, updateStep } = await openWebAppPlan();
  const look = stepFor("design-application");
  if (!look) throw new Error("missing design-application step");

  const pending = await updateStep("design-application", (step) => ({
    id: step.id,
    title: "Write summary",
    kind: "summary",
    skipped: { why: "Covered elsewhere." },
  }));
  expect(pending.isError).toBeUndefined();
  expect(pending.data).toEqual({ card: "q-1", status: "pending_approval" });
  expect(asked).toHaveLength(1);
  expect(stepFor("design-application")?.skipped).toBeUndefined();

  const card = asked[0];
  const prompt =
    card && "questions" in card.asked ? card.asked.questions?.[0] : undefined;
  expect(prompt?.question).toContain(`skip "${look.title}"`);
  expect(prompt?.question).toContain(
    `replace "${look.title}" with "Write summary"`,
  );

  if (!card?.resume) throw new Error("missing confirmation resume payload");
  const approved = await handleSetPlanAnswer(session, card.resume.call, {
    answers: { confirm: [PLAN_CHANGE_APPROVE_LABEL] },
  });
  expect(approved.isError).toBeUndefined();
  const updated = data().plan?.steps.find((step) => step.id === look.id);
  expect(updated && "kind" in updated ? updated.kind : undefined).toBe(
    "summary",
  );
  expect(updated?.skipped?.why).toBe("Covered elsewhere.");
});
