import { expect, test } from "bun:test";
import { and, eq } from "drizzle-orm";
import { createArtifact } from "@corbits/artifacts";
import { principal } from "@intx/db/schema";
import {
  call,
  calls,
  execute,
  ok,
  openProject,
  refused,
  results,
  say,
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
const NOT_YET = "The requirements come first.";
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
const SAMPLE_PAGE = `<!doctype html>
<html lang="en">
<body><main><h1>This month's pick</h1></main></body>
</html>
`;
// Writing the requirements clears the saved outline, so the writer saves the one it means to file.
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
// The coordinator adds the web app plan, then has the requirements written.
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

async function saveOutline(project: ScriptedProject, outline: object) {
  const saved = await project.call("POST", `${project.path}/values`, {
    values: { "requirements.outline": outline },
  });
  expect(saved.status).toBe(200);
}

// Files a document of the kind as the project's person, as a run that wrote it would.
async function fileAs(project: ScriptedProject, kind: string, content: string) {
  const [person] = await project.hub.db
    .select({ principalId: principal.id })
    .from(principal)
    .where(
      and(eq(principal.tenantId, project.tenantId), eq(principal.kind, "user")),
    );
  if (person === undefined) throw new Error("The project has no person");
  const scope = { tenantId: project.tenantId, ...person };
  await project.hub.db.transaction((tx) =>
    createArtifact(tx, {
      scope,
      ownerPrincipalId: scope.principalId,
      kind,
      title: kind,
      content,
      source: { origin: "workflow" },
    }),
  );
}

async function plannedSteps(project: ScriptedProject) {
  const { steps } = await project.hub.client.projectPlan(
    project.tenantId,
    project.projectId,
  );
  return steps.flatMap((step) => {
    if ("steps" in step) return step.steps;
    return [step];
  });
}

async function stepTitled(project: ScriptedProject, title: string) {
  const found = (await plannedSteps(project)).find(
    (step) => step.title === title,
  );
  if (found === undefined) throw new Error(`No step ${title}`);
  return found;
}

const openQuestions = async (project: ScriptedProject) =>
  (await project.questions()).filter((asked) => asked.status === "open");

test("decide-layout opens only once requirements are filed and the outline asks something, and saves the person's picks", async () => {
  const project = await openReadingList(
    [
      turn(user("reading list"), say(PLAN_SET)),
      turn(user("Lay it out"), decideLayout("c_early")),
      turn(results(refused("c_early", "execute")), say(NOT_YET)),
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
    // The outline alone does not open the screen: the requirements must be filed.
    await saveOutline(project, BOTH);
    await project.say("Lay it out.");
    await project.heard(NOT_YET);

    expect(
      (await project.call("PUT", `${project.path}/plan`, PLAN)).status,
    ).toBe(200);
    await project.say("Write the requirements.");
    const asked = await project.question();
    // The person's picks win over the sidebar and table recommended.
    expect(
      (await project.answer(asked.signalName, { output: PICKS })).status,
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
    await fileAs(project, "product_requirements", "# Reading list");
    await fileAs(
      project,
      "design_option",
      JSON.stringify({
        files: {
          "DESIGN.md": "# Reading list",
          "designs/index.html": "<h1>Reading list</h1>",
        },
      }),
    );
    await saveOutline(project, BOTH);
    await project.say("Lay it out.");
    const asked = await project.question();
    expect(asked.asked).toMatchObject({
      plugin: "designer",
      action: "decide-layout",
    });
    expect(
      (await project.answer(asked.signalName, { output: PICKS })).status,
    ).toBe(200);
    await project.heard(SAVED);
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("adding the web app plan holds the layout step as optional, which fails once the host checks a plan's screen step with project values or their keys", async () => {
  const project = await openProject({
    start: { idea: IDEA, title: "Reading List" },
    runs: {
      coordinator: { role: "coordinator", turns: WEB_APP_PLAN.slice(0, 2) },
    },
  });
  try {
    await project.heard(PLANNED);
    const titles = (await plannedSteps(project)).map(({ title }) => title);
    expect(titles.indexOf(LAYOUT_STEP)).toBe(titles.indexOf(LOOK_STEP) + 1);
    const layout = await stepTitled(project, LAYOUT_STEP);
    expect(layout).toMatchObject({
      plugin: "designer",
      action: "decide-layout",
      optional: true,
      finished: false,
    });
    expect((await stepTitled(project, DESIGN_STEP)).after).toBe(layout.id);
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("on the web app plan, the layout step opens the question once requirements are filed, saves the picks and is done", async () => {
  const project = await openReadingList(
    [
      ...WEB_APP_PLAN,
      turn(user(FILED), decideLayout("c_layout")),
      turn(results(ok("c_layout", "execute")), say(SAVED)),
    ],
    BOTH,
  );
  try {
    await project.heard(PLANNED);
    await project.say("Write the requirements.");
    const asked = await project.question();
    expect(asked.asked).toMatchObject({
      plugin: "designer",
      action: "decide-layout",
    });
    expect(
      (await project.answer(asked.signalName, { output: PICKS })).status,
    ).toBe(200);
    await project.heard(SAVED);
    expect(
      await project.values(["layout.navigation", "layout.records"]),
    ).toEqual({ "layout.navigation": "top-bar", "layout.records": "cards" });
    expect(await stepTitled(project, LAYOUT_STEP)).toMatchObject({
      state: "done",
      finished: true,
    });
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
    const sampled = await project.call("POST", `${project.path}/values`, {
      values: { "design.sample-html": SAMPLE_PAGE },
    });
    expect(sampled.status).toBe(200);
    await project.say("Write the requirements.");
    // The layout waits for the look, so the person takes a design before it is asked.
    const look = await project.question();
    expect(look.asked).toMatchObject({
      plugin: "designer",
      action: "design-application",
    });
    expect(
      (
        await project.answer(look.signalName, {
          output: { path: "quick", design: "corner-bakery" },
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
