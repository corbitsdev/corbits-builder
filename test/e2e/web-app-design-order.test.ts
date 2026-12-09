import { expect, test } from "bun:test";
import { resolve } from "node:path";
import { and, eq } from "drizzle-orm";
import { createArtifact } from "@corbits/artifacts";
import { principal } from "@intx/db/schema";
import {
  call,
  execute,
  ok,
  openProject,
  refused,
  results,
  say,
  turn,
  user,
  type ScriptedProject,
} from "./support/scripted-project.ts";

const marketStall: { light: { primary: { $value: { hex: string } } } } =
  await Bun.file(
    resolve(
      import.meta.dir,
      "../../plugins/designer/tokens/market-stall.tokens.json",
    ),
  ).json();

const SAMPLE = "design.sample-html";
const SAMPLE_TITLE = "Draft a sample page";
const LOOK_TITLE = "Choose the look";
const LAYOUT_TITLE = "Decide the layout";
const CRAFT_TITLE = "Craft your design";
const PAGE = `<!doctype html>
<html lang="en">
<head><style>body { background: var(--background); color: var(--foreground); font-family: var(--font-sans); }</style></head>
<body><main><h1>Today's walks</h1><p>Biscuit, 9:00, Elm Park</p></main></body>
</html>
`;
const SAMPLED = "Drafted the walk list.";
const DRAFT = {
  instruction:
    "Draft the sample page of a dog-walking app where walkers see today's walks.",
};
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

// A look of the person's own that names none of the designer's themes, with what to design.
const OWN_MOCKUP = {
  instruction: "Design a mockup of a dog-walking app for walkers.",
  lookIdeas: "Warm market colors.",
  concepts: [{ label: "Market morning", direction: "Warm stalls at dawn." }],
  createTheme: true,
  audience: "Dog walkers checking the day's walks.",
  screens: ["Today: the day's walks"],
};

const plannedSteps = async (project: ScriptedProject) =>
  (
    await project.hub.client.projectPlan(project.tenantId, project.projectId)
  ).steps.flatMap((step) => ("steps" in step ? step.steps : [step]));

const stepTitled = async (project: ScriptedProject, title: string) => {
  const found = (await plannedSteps(project)).find(
    (step) => step.title === title,
  );
  if (found === undefined) throw new Error(`No step ${title}`);
  return found;
};

// Files the requirements as the project's person and approves them, so only the plan's order holds
// the design steps.
async function approvedRequirements(project: ScriptedProject) {
  const [person] = await project.hub.db
    .select({ principalId: principal.id })
    .from(principal)
    .where(
      and(eq(principal.tenantId, project.tenantId), eq(principal.kind, "user")),
    );
  if (person === undefined) throw new Error("The project has no person");
  const scope = { tenantId: project.tenantId, ...person };
  const filed = await project.hub.db.transaction((tx) =>
    createArtifact(tx, {
      scope,
      ownerPrincipalId: scope.principalId,
      kind: "product_requirements",
      title: "Requirements",
      content: "# Walks",
      source: { origin: "manual" },
    }),
  );
  const approved = await project.call(
    "POST",
    `${project.path}/artifacts/${filed.id}/approval`,
    { version: filed.version },
  );
  expect(approved.status).toBe(200);
}

test("on the web app plan, the look waits for the sample page, and the design is crafted only once the look is chosen and the layout step is declined", async () => {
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
            execute("c_draft", "designer", "draft-sample", DRAFT),
          ),
          // Each start is its own reply, as one that may show a screen must be.
          turn(
            results(ok("c_draft", "execute")),
            execute("c_look_early", "designer", "design-application", {}),
          ),
          turn(
            results(refused("c_look_early", "execute", SAMPLE)),
            execute("c_craft_early", "designer", "mockup", MOCKUP),
          ),
          turn(
            results(refused("c_craft_early", "execute")),
            say("Drafting the sample."),
          ),
          turn(
            user(SAMPLED),
            execute("c_look", "designer", "design-application", {}),
          ),
          turn(
            results(ok("c_look", "execute", "corner-bakery")),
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
        ],
      },
      sampler: {
        role: "sampler",
        turns: [
          turn(
            user(),
            call("s_save", "report_values", {
              values: [{ name: SAMPLE, value: PAGE }],
            }),
          ),
          turn(results(ok("s_save", "report_values")), say(SAMPLED)),
        ],
      },
      designer: {
        role: "designer",
        // Replies before any work, until the director ends the run as not finished.
        turns: ["one", "two", "three", "four"].map((reply, at) =>
          turn(
            user(at === 0 ? "Corner bakery" : undefined),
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
    await project.heard("Drafting the sample.");
    expect(await project.actionsRun()).toEqual(["designer draft-sample"]);

    const asked = await project.question();
    expect(asked.asked).toMatchObject({
      plugin: "designer",
      action: "design-application",
    });
    expect(await stepTitled(project, SAMPLE_TITLE)).toMatchObject({
      state: "done",
    });
    expect(await stepTitled(project, CRAFT_TITLE)).toMatchObject({
      state: "waiting",
      needs: [expect.stringContaining(LAYOUT_TITLE)],
    });
    expect(await project.actionsRun()).toEqual(["designer draft-sample"]);

    const answered = await project.answer(asked.signalName, {
      output: { path: "quick", design: "corner-bakery" },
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
    expect(await project.actionsRun()).toEqual(["designer draft-sample"]);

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
    expect(await project.actionsRun()).toEqual([
      "designer draft-sample",
      "designer mockup",
    ]);
    await project.heard("The designer stopped.");
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);

test("with no plan, a new app's first design is refused until the person chooses a design, then starts in that design's stylesheet", async () => {
  const primary = marketStall.light.primary.$value.hex;
  const project = await openProject({
    start: { idea: "A dog-walking app for walkers.", title: "Walks" },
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
            results(refused("c_bare", "execute", "design-application")),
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
            user("Market stall"),
            call("d_read", "read_file", {
              path: ".builder/designs/styles.css",
            }),
          ),
          // Replies before any work, until the director ends the run as not finished.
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
    const sampled = await project.call("POST", `${project.path}/values`, {
      values: { [SAMPLE]: PAGE },
    });
    expect(sampled.status).toBe(200);
    await project.say("Design it.");
    await project.heard("Choose a design first.");
    expect(await project.actionsRun()).toEqual([]);

    const chosen = await project.call("POST", `${project.path}/values`, {
      values: {
        "design.tokens": { "market-stall": marketStall },
        "design.theme": "market-stall",
      },
    });
    expect(chosen.status).toBe(200);
    await project.say("Chosen.");
    await project.heard("The designer stopped.");
    expect(await project.actionsRun()).toEqual(["designer mockup"]);
    await project.finish();
  } finally {
    await project.close();
  }
}, 600_000);
