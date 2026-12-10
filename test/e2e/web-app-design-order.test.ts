import { expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import {
  call,
  execute,
  fileAs,
  ok,
  openProject,
  refused,
  results,
  say,
  stepTitled,
  turn,
  user,
  type ScriptedProject,
} from "./support/scripted-project.ts";
import { toolReplay } from "./support/tool-replay.ts";

const pastel: {
  color: { light: { primary: { $value: { hex: string } } } };
} = await Bun.file(
  resolve(import.meta.dir, "../../plugins/designer/tokens/pastel.tokens.json"),
).json();

const LOOK_TITLE = "Choose the look";
const LAYOUT_TITLE = "Decide the layout";
const CRAFT_TITLE = "Craft your design";
const REVIEW_TITLE = "Review the design";
const BUILD_PLAN_TITLE = "Write the build plan";
const MOCKUP = {
  instruction: "Design a mockup of a dog-walking app for walkers.",
  lookIdeas: "The corner bakery look the person took.",
  concepts: [
    {
      label: "Friendly",
      direction: "Walkers check the day's walks on their phones between walks.",
    },
  ],
};

// An outline that asks both layout questions, and the person's picks for them.
const OUTLINE = {
  mostlyOn: "computer",
  sections: [
    { name: "Walks", pages: ["Today", "Past walks"] },
    { name: "Dogs", pages: [] },
  ],
  lists: [{ name: "Walks", fields: ["Dog", "Time", "Route"], compared: true }],
};
const PICKS = { navigation: "top-bar", records: "cards" };

// This look names no theme of the designer.
const OWN_MOCKUP = {
  instruction: "Design a mockup of a dog-walking app for walkers.",
  lookIdeas: "Warm market colors.",
  concepts: [{ label: "Market morning", direction: "Warm stalls at dawn." }],
  audience: "Dog walkers checking the day's walks.",
  screens: ["Today: the day's walks"],
};

// The requirements are approved, so only the plan order holds back the design steps.
async function approvedRequirements(project: ScriptedProject) {
  const filed = await fileAs(
    project,
    "product_requirements",
    "# Walks",
    "manual",
  );
  const approved = await project.call(
    "POST",
    `${project.path}/artifacts/${filed.id}/approval`,
    { version: filed.version },
  );
  expect(approved.status).toBe(200);
}

test("on the web app plan, the look opens before the design, and the design waits for the layout step until it is declined", async () => {
  const project = await openProject({
    start: { idea: "A dog-walking app for walkers.", title: "Walks" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(
            user("dog-walking"),
            call("c_add", "plan", { operation: "add", plan: "build-web-app" }),
          ),
          turn(results(ok("c_add", "plan")), say("Planned.")),
          turn(user(), say("Approval noted.")),
          turn(
            user("Design it"),
            execute("c_craft_early", "designer", "mockup", MOCKUP),
          ),
          turn(
            results(ok("c_craft_early", "execute", "quiet")),
            execute("c_craft_held", "designer", "mockup", MOCKUP),
          ),
          turn(
            results(refused("c_craft_held", "execute")),
            say("The layout comes first."),
          ),
          turn(user(), execute("c_craft", "designer", "mockup", MOCKUP)),
          turn(
            results(ok("c_craft", "execute", '"started":true')),
            say("Crafting."),
          ),
          turn(user(), say("The designer stopped.")),
          turn(user(), say("The look is left out.")),
        ],
      },
      designer: {
        role: "designer",
        // The designer replies with no work until the director ends the run as not finished.
        turns: ["one", "two", "three", "four"].map((reply, at) =>
          turn(
            user(at === 0 ? "Friendly" : undefined),
            say(`Stopping ${reply}.`),
          ),
        ),
      },
    },
  });
  try {
    await project.heard("Planned.");
    await approvedRequirements(project);
    await project.heard("Approval noted.");

    await project.say("Design it.");
    const asked = await project.question();
    expect(asked.asked).toMatchObject({
      plugin: "designer",
      action: "design-application",
    });
    expect(await stepTitled(project, CRAFT_TITLE)).toMatchObject({
      state: "waiting",
      needs: [expect.stringContaining(LAYOUT_TITLE)],
    });
    expect(await stepTitled(project, BUILD_PLAN_TITLE)).toMatchObject({
      state: "waiting",
      needs: expect.arrayContaining([expect.stringContaining(REVIEW_TITLE)]),
    });
    expect(await project.actionsRun()).toEqual([]);

    const answered = await project.answer(asked.signalName, {
      output: { path: "quick", design: "quiet" },
    });
    expect(answered.status).toBe(200);
    await project.heard("The layout comes first.");
    expect(await stepTitled(project, LOOK_TITLE)).toMatchObject({
      state: "done",
    });
    expect(await stepTitled(project, CRAFT_TITLE)).toMatchObject({
      state: "waiting",
      needs: [expect.stringContaining(LAYOUT_TITLE)],
    });
    expect(await project.actionsRun()).toEqual([]);

    const layout = await stepTitled(project, LAYOUT_TITLE);
    const declined = await project.call(
      "POST",
      `${project.path}/plan/steps/${layout.id}/decline`,
    );
    expect(declined.status).toBe(200);
    await project.heard("Crafting.");
    expect(await stepTitled(project, LAYOUT_TITLE)).toMatchObject({
      state: "skipped",
    });
    expect(await project.actionsRun()).toEqual(["designer mockup"]);
    await project.heard("The designer stopped.");

    const look = await stepTitled(project, LOOK_TITLE);
    const lookDeclined = await project.call(
      "POST",
      `${project.path}/plan/steps/${look.id}/decline`,
    );
    expect(lookDeclined.status).toBe(200);
    await project.heard("The look is left out.");
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("on the web app plan, a design started before the look opens the look, then the layout, then starts", async () => {
  const project = await openProject({
    start: { idea: "A dog-walking app for walkers.", title: "Walks" },
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(
            user("dog-walking"),
            call("c_add", "plan", { operation: "add", plan: "build-web-app" }),
          ),
          turn(results(ok("c_add", "plan")), say("Planned.")),
          turn(user(), say("Approval noted.")),
          turn(
            user("Design it"),
            execute("c_craft_look", "designer", "mockup", MOCKUP),
          ),
          turn(
            results(ok("c_craft_look", "execute", "quiet")),
            execute("c_craft_layout", "designer", "mockup", MOCKUP),
          ),
          turn(
            results(ok("c_craft_layout", "execute")),
            execute("c_craft", "designer", "mockup", MOCKUP),
          ),
          turn(
            results(ok("c_craft", "execute", '"started":true')),
            say("Crafting."),
          ),
          turn(user(), say("The designer stopped.")),
        ],
      },
      designer: {
        role: "designer",
        // Replies before any work, until the director ends the run as not finished.
        turns: ["one", "two", "three", "four"].map((reply, at) =>
          turn(
            user(at === 0 ? "Friendly" : undefined),
            say(`Stopping ${reply}.`),
          ),
        ),
      },
    },
  });
  try {
    await project.heard("Planned.");
    await approvedRequirements(project);
    await project.heard("Approval noted.");
    const outline = await project.call("POST", `${project.path}/values`, {
      values: { "requirements.outline": OUTLINE },
    });
    expect(outline.status).toBe(200);

    await project.say("Design it.");
    const look = await project.question();
    expect(look.asked).toMatchObject({
      plugin: "designer",
      action: "design-application",
    });
    expect(
      (
        await project.answer(look.signalName, {
          output: { path: "quick", design: "quiet" },
        })
      ).status,
    ).toBe(200);

    const layout = await project.until("the next open question", async () =>
      (await project.questions()).find(
        (asked) =>
          asked.status === "open" && asked.signalName !== look.signalName,
      ),
    );
    expect(layout.asked).toMatchObject({
      plugin: "designer",
      action: "decide-layout",
    });
    expect(await project.actionsRun()).toEqual([]);
    expect(
      (await project.answer(layout.signalName, { output: PICKS })).status,
    ).toBe(200);

    await project.heard("The designer stopped.");
    expect(await project.actionsRun()).toEqual(["designer mockup"]);
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("with no plan, a look that names no theme is refused, and starts in the chosen design's stylesheet once one is saved", async () => {
  const primary = pastel.color.light.primary.$value.hex;
  // The designer only reads a file. Replay runs a read without a sandbox, so it records no line.
  const recordings = await mkdtemp(join(tmpdir(), "builder-e2e-tools-"));
  const project = await openProject({
    start: { idea: "A dog-walking app for walkers.", title: "Walks" },
    toolReplay: toolReplay(recordings),
    runs: {
      coordinator: {
        role: "coordinator",
        turns: [
          turn(user("dog-walking"), say("Tell me when to design.")),
          turn(
            user("Design it"),
            execute("c_bare", "designer", "mockup", OWN_MOCKUP),
          ),
          turn(
            results(refused("c_bare", "execute")),
            say("Choose a design first."),
          ),
          turn(
            user("Chosen"),
            execute("c_craft", "designer", "mockup", OWN_MOCKUP),
          ),
          turn(
            results(ok("c_craft", "execute", '"started":true')),
            say("Crafting."),
          ),
          turn(user(), say("The designer stopped.")),
        ],
      },
      designer: {
        role: "designer",
        turns: [
          turn(
            user("Market morning"),
            call("d_read", "read_file", {
              path: ".builder/designs/styles.css",
            }),
          ),
          // The designer replies with no work until the director ends the run as not finished.
          turn(
            results(ok("d_read", "read_file", primary)),
            say("Stopping one."),
          ),
          ...["two", "three", "four"].map((reply) =>
            turn(user(), say(`Stopping ${reply}.`)),
          ),
        ],
      },
    },
  });
  try {
    await project.heard("Tell me when to design.");
    await project.say("Design it.");
    await project.heard("Choose a design first.");
    expect(await project.actionsRun()).toEqual([]);

    const chosen = await project.call("POST", `${project.path}/values`, {
      values: {
        "design.tokens": { pastel },
        "design.theme": "pastel",
      },
    });
    expect(chosen.status).toBe(200);
    await project.say("Chosen.");
    await project.heard("The designer stopped.");
    expect(await project.actionsRun()).toEqual(["designer mockup"]);
    await project.finish();
  } finally {
    await project.close();
    await rm(recordings, { recursive: true, force: true });
  }
}, 600_000);
