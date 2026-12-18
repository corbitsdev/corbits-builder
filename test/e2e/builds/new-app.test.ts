import { expect, test } from "bun:test";
import { join } from "node:path";
import {
  call,
  execute,
  ok,
  openProject,
  recorded,
  refused,
  results,
  say,
  stepTitled,
  turn,
  user,
  withLongerCheck,
  type Run,
  type ScriptedProject,
  type Turn,
} from "../support/scripted-project.ts";
import { COORDINATOR_REF } from "../support/runs.ts";
import { toolReplay } from "../support/tool-replay.ts";

const TOOL_REPLAY = toolReplay(
  join(import.meta.dir, "../../fixtures/pipeline/tools"),
);

const IDEA =
  "I want a weather app where the whole screen animates to match the live weather.";
const REQUIREMENTS = {
  instruction:
    "An animated weather web app: current conditions, 24-hour and 7-day forecasts, saved cities and a compare view, using Open-Meteo.",
};
// The concept the recorded designer was given, which its turns expect.
const CONCEPT = {
  label: "Adaptive weather-driven",
  direction:
    "Modern and sleek base: crisp neutrals, system sans-serif, generous whitespace, subtle depth, with frosted soft panels over the scene. The accent and background palette shift per weather condition and day/night (e.g. warm amber for hot, slate blue for rain, deep indigo for night). Flexible layout that reflows between phone and desktop.",
};
const MOCKUP = {
  instruction:
    "Design one adaptive, weather-driven UI for the Animated Weather App: full-screen animated weather scenes with palettes that shift with the weather, current conditions, 24-hour and 7-day forecasts, city search, saved cities, a compare view and settings, on phone and desktop.",
  lookIdeas:
    "Dynamic and flexible look that adapts its palette and full-screen weather animations to the current condition and time of day, with frosted readable panels.",
  concepts: [CONCEPT],
  createTheme: true,
};
const DESIGNER_REPORT = "The weather-driven design is filed";
const LOOK = { path: "quick", design: "glass" };

// The coordinator's turns with the recorded weather project's specialists, by the run keys the
// turns use.
const weatherRuns = async (
  coordinator: readonly Turn[],
): Promise<Record<string, Run>> => ({
  coordinator: { role: "coordinator", turns: coordinator },
  requirements: { role: "writer", turns: await recorded("writer-4") },
  designer: { role: "designer", turns: await recorded("designer-1") },
  plan: { role: "writer", turns: await recorded("writer-5") },
  coder: { role: "coder", turns: withLongerCheck(await recorded("coder-1")) },
});

const approvedRequirements = results(
  ok("c_approve_requirements", "execute", '"approved"'),
);

const LOOK_CHOSEN = "The look is chosen.";
const LAYOUT_STEP = "Decide the layout";

const chooseTheLook = execute("c_look", "designer", "design-application", {});
const mockupStarted = turn(
  results(ok("c_mockup", "execute")),
  say("A designer is on it."),
);
// With approvals handed over, the plan skips the optional layout step.
const lookThenMockup: readonly Turn[] = [
  turn(
    results(ok("c_look", "execute", LOOK.design)),
    execute("c_mockup", "designer", "mockup", MOCKUP),
  ),
  mockupStarted,
];
// The mockup waits for the optional layout step until the person declines it.
const lookLayoutThenMockup: readonly Turn[] = [
  turn(results(ok("c_look", "execute", LOOK.design)), say(LOOK_CHOSEN)),
  turn(
    user("declined the plan step"),
    execute("c_mockup", "designer", "mockup", MOCKUP),
  ),
  mockupStarted,
];

const LONG_WAY: readonly Turn[] = [
  turn(
    user("weather app"),
    call("c_follow", "plan", { operation: "add", plan: "build-web-app" }),
  ),
  turn(results(ok("c_follow", "plan", "write-requirements")), say("Planned.")),
  turn(
    user("Write the requirements"),
    execute("c_requirements", "writer", "write-requirements", REQUIREMENTS),
  ),
  turn(results(ok("c_requirements", "execute")), say("A writer is on it.")),
  turn(
    user("written the requirements"),
    execute("c_approve_requirements", "writer", "approve", {
      kinds: ["product_requirements"],
    }),
  ),
  turn(approvedRequirements, chooseTheLook),
  ...lookLayoutThenMockup,
  turn(
    user(DESIGNER_REPORT),
    execute("c_choose", "designer", "review", {
      note: "The weather-driven design. Approve it to build from it.",
    }),
  ),
  // The review's answer and the hub's note of the choice it recorded reach the coordinator in one
  // request: the answer's effects are applied before the run takes the answer.
  turn(
    user(`The person chose the ${CONCEPT.label}`),
    execute("c_plan", "writer", "write-build-plan", {
      instruction: "Plan the build of the approved requirements and design.",
    }),
  ),
  turn(
    results(ok("c_plan", "execute")),
    say("A writer is planning the build."),
  ),
  turn(
    user("written the build plan"),
    execute("c_approve_plan", "writer", "approve", { kinds: ["build_plan"] }),
  ),
  turn(
    results(ok("c_approve_plan", "execute", '"approved"')),
    execute("c_build_try", "coder", "build", {
      starter: "web-app",
      instruction: "Build the whole app from the plan and the chosen design.",
    }),
  ),
  // Skip's answer and the hub's note that it declined the step reach the coordinator in one
  // request.
  turn(
    user("declined the plan step"),
    execute("c_build", "coder", "build", {
      starter: "web-app",
      instruction: "Build the whole app from the plan and the chosen design.",
    }),
  ),
  turn(results(ok("c_build", "execute")), say("A coder is building it.")),
  turn(
    user("Animated Weather"),
    execute("c_manual", "writer", "write", {
      kind: "user_manual",
      title: "Animated Weather App User Manual",
      instruction: "Write a clear user manual for the Animated Weather App.",
    }),
  ),
  turn(results(ok("c_manual", "execute")), say("A writer is documenting it.")),
  turn(user("User manual filed"), say("Your app and user manual are ready.")),
];

const MANUAL_RUN: Run = {
  role: "writer",
  turns: [
    turn(
      user(),
      call("w_manual", "write_artifact", {
        kind: "user_manual",
        title: "Animated Weather App User Manual",
        content:
          "## In short\n- Open the app to see live weather animations and forecasts for your saved cities.\n\n## Getting started\nSearch for any city and save it to compare forecasts side by side.",
      }),
    ),
    turn(results(ok("w_manual", "write_artifact")), say("User manual filed.")),
  ],
};

/** The person approves the first version of the document of the kind once it is put to them. */
async function approveFirst(project: ScriptedProject, kind: string) {
  const filed = await project.filed(kind, 1);
  const open = await project.question();
  const answered = await project.answer(open.gateRef, {
    output: { approved: [{ kind, artifactId: filed.artifactId, version: 1 }] },
  });
  expect(answered.status).toBe(200);
}

async function chooseLook(project: ScriptedProject) {
  const open = await project.until("the look's screen", async () =>
    (await project.questions()).find(
      (asked) =>
        asked.status === "open" &&
        "plugin" in asked.asked &&
        asked.asked.plugin === "designer" &&
        asked.asked.action === "design-application",
    ),
  );
  const answered = await project.answer(open.gateRef, { output: LOOK });
  expect(answered.status).toBe(200);
}

async function declineLayout(project: ScriptedProject) {
  const layout = await stepTitled(project, LAYOUT_STEP);
  const declined = await project.call(
    "POST",
    `${project.path}/plan/steps/${layout.id}/decline`,
  );
  expect(declined.status).toBe(200);
}

test("a new web app the long way: requirements approved, a design chosen, a build plan approved, the app built, and the plan finished", async () => {
  const project = await openProject({
    start: { idea: IDEA, title: "Animated Weather App" },
    runs: { ...(await weatherRuns(LONG_WAY)), manual: MANUAL_RUN },
    toolReplay: TOOL_REPLAY,
  });
  try {
    await project.heard("Planned.");
    await project.say("Write the requirements.");
    await approveFirst(project, "product_requirements");
    await chooseLook(project);
    await project.heard(LOOK_CHOSEN);
    await declineLayout(project);
    const option = await project.filed("design_option", 1);
    const review = await project.question();
    const chosen = await project.answer(review.gateRef, {
      output: {
        decision: "approved",
        option: option.artifactId,
        version: option.version,
        comments: [],
      },
    });
    expect(chosen.status).toBe(200);
    await approveFirst(project, "build_plan");
    const signOff = await project.until(
      "stakeholder sign-off question",
      async () =>
        (await project.questions()).find(
          (asked) =>
            asked.status === "open" &&
            "plugin" in asked.asked &&
            asked.asked.plugin === "stakeholder-approvals" &&
            asked.asked.action === "sign-off",
        ),
    );
    const skipped = await project.answer(signOff.gateRef, {
      output: { chose: "skip" },
    });
    expect(skipped.status).toBe(200);
    await project.filed("app", 1);
    await project.filed("user_manual", 1);
    await project.heard("Your app and user manual are ready.");

    const design = await project.filed("design");
    expect(design.approvedVersion).toBe(design.version);
    // The plan finished, so the coordinator's read of the project follows no plan any more.
    const run = {
      runId: project.coordinatorRunId(),
      directorRef: COORDINATOR_REF,
      labels: {
        workspace: project.hub.workspaceTenantId,
        project: project.projectId,
      },
    };
    const { worker } = project.hub.features();
    const read = await worker.host.projects.discoverContext({
      run,
      actor: project.hub.services().access.actorForRun(run),
      projectId: project.projectId,
    });
    expect(read.following).toEqual([]);
    expect(await project.actionsRun()).toEqual([
      "writer write-requirements",
      "designer mockup",
      "writer write-build-plan",
      "coder build",
      "writer write",
    ]);
    await project.finish();
  } finally {
    await project.close();
  }
}, 900_000);

const executes = ["c_requirements", "c_mockup", "c_plan", "c_build"];

test("just build it: a build before any document is refused, the person hands approvals over once, chooses the look, and the plan runs to a built app with no approval asked", async () => {
  const project = await openProject({
    start: { idea: `${IDEA} Just build it.`, title: "Animated Weather App" },
    toolReplay: TOOL_REPLAY,
    runs: await weatherRuns([
      turn(
        user("Just build it"),
        execute("c_build_early", "coder", "build", {
          starter: "web-app",
          instruction:
            "Build an animated weather web app: current conditions and forecasts, the whole screen animating to the live weather.",
        }),
      ),
      turn(
        results(refused("c_build_early", "execute", "product requirements")),
        execute("c_hand_over", "project", "hand-over", { decides: "person" }),
      ),
      turn(
        results(ok("c_hand_over", "execute", '"builder"')),
        call("c_follow", "plan", { operation: "add", plan: "build-web-app" }),
      ),
      turn(
        results(ok("c_follow", "plan", "write-requirements")),
        execute("c_requirements", "writer", "write-requirements", REQUIREMENTS),
      ),
      turn(results(ok("c_requirements", "execute")), say("A writer is on it.")),
      turn(user("written the requirements"), chooseTheLook),
      ...lookThenMockup,
      turn(
        user(DESIGNER_REPORT),
        execute("c_plan", "writer", "write-build-plan", {
          instruction: "Plan the build of the requirements and the design.",
        }),
      ),
      turn(results(ok("c_plan", "execute")), say("A writer is on the plan.")),
      turn(
        user("written the build plan"),
        execute("c_build", "coder", "build", {
          starter: "web-app",
          instruction: "Build the whole app from the plan and the design.",
        }),
      ),
      turn(results(ok("c_build", "execute")), say("A coder is building it.")),
      turn(user("Animated Weather"), say("Your app is built.")),
    ]),
  });
  try {
    const handOver = await project.question();
    expect(handOver.asked).toMatchObject({
      plugin: "project",
      action: "hand-over",
    });
    const handed = await project.answer(handOver.gateRef, {
      output: { decides: "builder" },
    });
    expect(handed.status).toBe(200);
    await project.filed("product_requirements", 1);
    // The person chooses the look even after handing over approvals.
    await chooseLook(project);
    // Each run gets its own wait, because all runs together can take longer than one wait.
    for (const kind of ["design_option", "build_plan"])
      await project.filed(kind, 1);
    await project.filed("app", 1);
    await project.heard("Your app is built.");

    // Only the hand-over and the look were ever put to the person.
    expect(await project.questions()).toMatchObject([
      { gateRef: handOver.gateRef, status: "answered" },
      { asked: { action: "design-application" }, status: "answered" },
    ]);
    expect((await project.filed("design", 1)).approvedVersion).toBe(1);
    for (const id of executes) {
      const started = project.resultOf(id);
      expect(started.isError).toBe(false);
      expect(started.text).not.toContain('"advice"');
    }
    await project.finish();
  } finally {
    await project.close();
  }
}, 900_000);
