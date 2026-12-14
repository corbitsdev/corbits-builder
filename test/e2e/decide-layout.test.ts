import { expect, test } from "bun:test";
import { sql } from "drizzle-orm";
import { catalogFor } from "@corbits-builder/hub/plugins/catalog";
import { PlanWrite } from "@corbits-builder/schemas/plan";
import {
  call,
  calls,
  execute,
  ok,
  openProject,
  refused,
  results,
  say,
  stepTitled,
  turn,
  user,
  type Run,
  type ScriptedProject,
  type Turn,
} from "./support/scripted-project.ts";

const IDEA = "A reading list where I track the books my book club picks.";
const INSTRUCTION = "Write requirements for the book club's reading list.";
const FILED = "The requirements are filed.";
const PLAN_SET = "Tell me when the plan is set.";
const SAVED = "Your layout is saved.";
const NOTHING = "There is nothing to choose.";
const PLANNED = "The web app plan is set.";
const WRITING = "The writer is on it.";
const LOOK_STEP = "Choose the look";
const LAYOUT_STEP = "Decide the layout";
const DESIGN_STEP = "Craft your design";
// Asks both questions, recommending a sidebar and a table.
const BOTH = {
  mostlyOn: "computer",
  sections: [
    { name: "Picks", pages: ["This month", "Past picks"] },
    { name: "Members", pages: [] },
  ],
  lists: [
    { name: "Books", fields: ["Title", "Author", "Month"], compared: true },
  ],
};
// A phone app whose one list shows a single field asks neither question.
const NOTHING_TO_ASK = {
  mostlyOn: "phone",
  sections: [
    { name: "Picks", pages: [] },
    { name: "Members", pages: [] },
  ],
  lists: [{ name: "Books", fields: ["Title"], compared: false }],
};
const PLAN = {
  steps: [
    {
      id: "requirements",
      title: "Write the requirements",
      plugin: "writer",
      action: "write-requirements",
      input: {},
      askFirst: false,
    },
  ],
};
const PICKS = { navigation: "top-bar", records: "cards" };
// Writing the requirements clears the saved outline, so the writer saves the outline it files.
const writerSaving = (outline: object): Run => ({
  role: "writer",
  turns: [
    turn(
      user(INSTRUCTION),
      calls(
        call("w_file", "write_artifact", {
          title: "Reading list requirements",
          content:
            "## In short\n- Members see every book the club picked.\n\n## What it does\nLists the club's picks in the order they were chosen.",
        }),
        call("w_outline", "report_values", {
          values: [{ name: "requirements.outline", value: outline }],
        }),
      ),
      ["write_artifact", "report_values"],
    ),
    turn(
      results(ok("w_file", "write_artifact"), ok("w_outline", "report_values")),
      say(FILED),
    ),
  ],
});
const WEB_APP_PLAN = [
  turn(
    user("reading list"),
    call("c_add", "plan", { operation: "add", plan: "build-web-app" }),
  ),
  turn(results(ok("c_add", "plan")), say(PLANNED)),
  turn(
    user("Write the requirements"),
    call("c_requirements", "execute", {
      plugin: "writer",
      action: "write-requirements",
      input: { instruction: INSTRUCTION },
    }),
  ),
  turn(results(ok("c_requirements", "execute")), say(WRITING)),
];

const decideLayout = (id: string) =>
  execute(id, "designer", "decide-layout", {});
const chooseLook = (id: string) =>
  execute(id, "designer", "design-application", {});

const openReadingList = (coordinator: readonly Turn[], outline: object) =>
  openProject({
    start: { idea: IDEA, title: "Reading List" },
    runs: {
      coordinator: { role: "coordinator", turns: coordinator },
      writer: writerSaving(outline),
    },
  });

// Files a design option as a designer run started for the concept files its submission.
async function fileOption(
  project: ScriptedProject,
  concept: string,
  files: Record<string, string>,
) {
  const runId = `r-${crypto.randomUUID().replaceAll("-", "")}`;
  await project.hub.db.execute(
    sql`insert into run_action (run_id, project_id, parent_run_id, plugin, action, agent, role, slot, concept) values (${runId}, ${project.projectId}, ${project.coordinatorRunId()}, 'designer', 'mockup', 'designer', 'designer', ${`designer-${concept}`}, ${concept})`,
  );
  const { artifacts } = project.hub.features();
  const { artifact } = await artifacts.write(
    { kind: "run", id: runId, tenantId: project.tenantId },
    project.projectId,
    {
      kind: "design_option",
      title: concept,
      content: JSON.stringify({ files }),
    },
  );
  return artifact;
}

// Saves the project's plan as the coordinator's plan tool saves it.
async function savePlan(project: ScriptedProject, plan: unknown) {
  const { artifacts, plans } = project.hub.features();
  const caller = {
    kind: "run",
    id: project.coordinatorRunId(),
    tenantId: project.tenantId,
  } as const;
  return plans.savePlan(
    caller,
    project.projectId,
    PlanWrite.assert(plan).steps,
    catalogFor(await artifacts.projectState(caller, project.projectId)),
  );
}

async function saveOutline(project: ScriptedProject, outline: object) {
  const saved = await project.call("POST", `${project.path}/values`, {
    values: { "requirements.outline": outline },
  });
  expect(saved.status).toBe(200);
}

const openQuestions = async (project: ScriptedProject) =>
  (await project.questions()).filter((asked) => asked.status === "open");

test("decide-layout opens only while the outline asks something, and saves the person's picks", async () => {
  const project = await openReadingList(
    [
      turn(user("reading list"), say(PLAN_SET)),
      turn(
        user("Write the requirements"),
        call("c_requirements", "execute", {
          plugin: "writer",
          action: "write-requirements",
          input: { instruction: INSTRUCTION },
          step: "requirements",
        }),
      ),
      turn(results(ok("c_requirements", "execute")), say(WRITING)),
      turn(user(FILED), decideLayout("c_layout")),
      turn(results(ok("c_layout", "execute")), say(SAVED)),
      turn(user("Ask again"), decideLayout("c_again")),
      turn(results(refused("c_again", "execute")), say(NOTHING)),
    ],
    BOTH,
  );
  try {
    await project.heard(PLAN_SET);
    await savePlan(project, PLAN);
    await project.say("Write the requirements.");
    const asked = await project.question();
    // The picks of the person win over the recommended sidebar and table.
    expect(
      (await project.answer(asked.gateRef, { output: PICKS })).status,
    ).toBe(200);
    await project.heard(SAVED);
    expect(
      await project.values(["layout.navigation", "layout.records"]),
    ).toEqual({ "layout.navigation": "top-bar", "layout.records": "cards" });

    await saveOutline(project, NOTHING_TO_ASK);
    await project.say("Ask again.");
    await project.heard(NOTHING);
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("decide-layout still opens the question once a design option is filed", async () => {
  const project = await openProject({
    start: { idea: IDEA, title: "Reading List" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("reading list"), say(PLAN_SET)),
          turn(user("Lay it out"), decideLayout("c_layout")),
          turn(results(ok("c_layout", "execute")), say(SAVED)),
        ],
      },
    },
  });
  try {
    await project.heard(PLAN_SET);
    await fileOption(project, "Reading list", {
      "DESIGN.md": "# Reading list",
      "designs/index.html": "<h1>Reading list</h1>",
    });
    await saveOutline(project, BOTH);
    await project.say("Lay it out.");
    const asked = await project.question();
    expect(asked.asked).toMatchObject({
      plugin: "designer",
      action: "decide-layout",
    });
    expect(
      (await project.answer(asked.gateRef, { output: PICKS })).status,
    ).toBe(200);
    await project.heard(SAVED);
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("on the web app plan, an outline with nothing to ask refuses the layout step, which stays undone while the design step stays offered", async () => {
  const project = await openReadingList(
    [
      ...WEB_APP_PLAN,
      turn(user(FILED), chooseLook("c_look")),
      turn(results(ok("c_look", "execute")), decideLayout("c_layout")),
      turn(results(refused("c_layout", "execute")), say(NOTHING)),
    ],
    NOTHING_TO_ASK,
  );
  try {
    await project.heard(PLANNED);
    await project.say("Write the requirements.");
    // The layout step waits for the look, so the person chooses a design first.
    const look = await project.question();
    expect(look.asked).toMatchObject({
      plugin: "designer",
      action: "design-application",
    });
    expect(
      (
        await project.answer(look.gateRef, {
          output: { path: "quick", design: "quiet" },
        })
      ).status,
    ).toBe(200);
    await project.heard(NOTHING);
    expect(await openQuestions(project)).toEqual([]);
    expect(await stepTitled(project, LOOK_STEP)).toMatchObject({
      state: "done",
    });
    const layout = await stepTitled(project, LAYOUT_STEP);
    expect(layout).toMatchObject({
      state: "not_started",
      finished: false,
    });
    const design = await stepTitled(project, DESIGN_STEP);
    expect(design.after).toBe(layout.id);
    expect(design.finished).toBe(false);
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);
