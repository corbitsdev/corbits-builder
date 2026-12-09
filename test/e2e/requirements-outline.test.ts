import { expect, test } from "bun:test";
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
  type ScriptedProject,
  type Turn,
} from "./support/scripted-project.ts";

const IDEA = "A reading list where I track the books my book club picks.";
const INSTRUCTION = "Write requirements for the book club's reading list.";
const REVISION = "Revise the requirements for the book club's reading list.";
const REVISED = "The requirements are revised.";
const NO_LAYOUT = "There is no layout to ask yet.";
const PLAN_INSTRUCTION = "Plan how to build the book club's reading list.";
const FILED = "The requirements are filed.";
const PLANNED = "The build plan is filed.";
const WRITTEN = "The requirements are written.";
const OUTLINE = {
  mostlyOn: "phone",
  sections: [
    { name: "Picks", pages: ["This month", "Past picks"] },
    { name: "Members", pages: [] },
  ],
  lists: [
    { name: "Books", fields: ["Title", "Author", "Month"], compared: true },
  ],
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

const fileRequirements = call("w_file", "write_artifact", {
  title: "Reading list requirements",
  content:
    "## In short\n- Members see every book the club picked.\n\n## What it does\nLists the club's picks in the order they were chosen.",
});
const saveOutline = (id: string) =>
  call(id, "report_values", {
    values: [{ name: "requirements.outline", value: OUTLINE }],
  });

// The coordinator starts the requirements as the plan's one step; what follows is the test's own.
const coordinatorTurns = (...after: Turn[]) => [
  turn(user("reading list"), say("Tell me when the plan is set.")),
  turn(
    user("Write the requirements"),
    call("c_requirements", "execute", {
      plugin: "writer",
      action: "write-requirements",
      input: { instruction: INSTRUCTION },
      step: "requirements",
    }),
  ),
  turn(results(ok("c_requirements", "execute")), say("The writer is on it.")),
  ...after,
];

// Sets the plan and has the coordinator start its requirements step.
async function startRequirements(project: ScriptedProject) {
  await project.heard("Tell me when the plan is set.");
  expect((await project.call("PUT", `${project.path}/plan`, PLAN)).status).toBe(
    200,
  );
  await project.say("Write the requirements.");
}

const requirementsStep = async ({
  hub,
  tenantId,
  projectId,
}: ScriptedProject) =>
  (await hub.client.projectPlan(tenantId, projectId)).steps.map(
    ({ id, state }) => ({ id, state }),
  );

test("a requirements writer that saves the outline finishes its step, and the project holds exactly that outline", async () => {
  const project = await openProject({
    start: { idea: IDEA, title: "Reading List" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: coordinatorTurns(turn(user(FILED), say(WRITTEN))),
      },
      writer: {
        role: "writer",
        turns: [
          turn(
            user(INSTRUCTION),
            calls(fileRequirements, saveOutline("w_outline")),
            ["write_artifact", "report_values"],
          ),
          turn(
            results(
              ok("w_file", "write_artifact"),
              ok("w_outline", "report_values"),
            ),
            say(FILED),
          ),
        ],
      },
    },
  });
  try {
    await startRequirements(project);
    await project.heard(WRITTEN);
    expect(await requirementsStep(project)).toEqual([
      { id: "requirements", state: "done" },
    ]);
    expect(await project.values(["requirements.outline"])).toEqual({
      "requirements.outline": OUTLINE,
    });
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("a requirements writer that saves no outline finishes its step the same, and a build plan writer may not save one", async () => {
  const project = await openProject({
    start: { idea: IDEA, title: "Reading List" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: coordinatorTurns(
          turn(
            user(FILED),
            execute("c_plan", "writer", "write-build-plan", {
              instruction: PLAN_INSTRUCTION,
            }),
          ),
          turn(results(ok("c_plan", "execute")), say("A planner is on it.")),
          turn(user(PLANNED), say("The build plan is written.")),
        ),
      },
      writer: {
        role: "writer",
        turns: [
          turn(user(INSTRUCTION), fileRequirements),
          turn(results(ok("w_file", "write_artifact")), say(FILED)),
        ],
      },
      planner: {
        role: "writer",
        turns: [
          turn(
            user(PLAN_INSTRUCTION),
            calls(
              call("p_file", "write_artifact", {
                title: "Reading list build plan",
                content:
                  "## In short\n- A **web app** that lists the club's picks.\n\n## Steps\nBuild the list page.",
              }),
              saveOutline("p_outline"),
            ),
            ["write_artifact", "report_values"],
          ),
          turn(
            results(
              ok("p_file", "write_artifact"),
              refused("p_outline", "report_values", "run_value_not_written"),
            ),
            say(PLANNED),
          ),
        ],
      },
    },
  });
  try {
    await startRequirements(project);
    await project.heard("The build plan is written.");
    expect(await requirementsStep(project)).toEqual([
      { id: "requirements", state: "done" },
    ]);
    expect(await project.values(["requirements.outline"])).toEqual({
      "requirements.outline": null,
    });
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("requirements written again without a new outline leave no outline, and the layout screen refuses", async () => {
  const project = await openProject({
    start: { idea: IDEA, title: "Reading List" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: coordinatorTurns(
          turn(
            user(FILED),
            execute("c_revise", "writer", "write-requirements", {
              instruction: REVISION,
            }),
          ),
          turn(results(ok("c_revise", "execute")), say("A reviser is on it.")),
          turn(
            user(REVISED),
            execute("c_layout", "designer", "decide-layout", {}),
          ),
          turn(results(refused("c_layout", "execute")), say(NO_LAYOUT)),
        ),
      },
      writer: {
        role: "writer",
        turns: [
          turn(
            user(INSTRUCTION),
            calls(fileRequirements, saveOutline("w_outline")),
            ["write_artifact", "report_values"],
          ),
          turn(
            results(
              ok("w_file", "write_artifact"),
              ok("w_outline", "report_values"),
            ),
            say(FILED),
          ),
        ],
      },
      reviser: {
        role: "writer",
        turns: [
          turn(user(REVISION), fileRequirements),
          turn(results(ok("w_file", "write_artifact")), say(REVISED)),
        ],
      },
    },
  });
  try {
    await startRequirements(project);
    await project.heard(NO_LAYOUT);
    expect(await project.values(["requirements.outline"])).toEqual({
      "requirements.outline": null,
    });
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);
