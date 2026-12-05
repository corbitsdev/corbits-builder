import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, waitFor } from "storybook/test";
import project from "@plugins/project/package.json";
import changeDirectionDefinition, {
  text,
} from "@plugins/project/src/change-direction/definition.ts";
import ChangeDirectionView from "@plugins/project/src/change-direction/view.tsx";
import pluginOffDefinition, {
  text as pluginOffText,
} from "@plugins/project/src/plugin-off/definition.ts";
import PluginOffView from "@plugins/project/src/plugin-off/view.tsx";
import handOverDefinition, {
  text as handOverText,
} from "@plugins/project/src/hand-over/definition.ts";
import HandOverView from "@plugins/project/src/hand-over/view.tsx";
import setupDefinition, {
  text as setupText,
} from "@plugins/project/src/setup/definition.ts";
import SetupView from "@plugins/project/src/setup/view.tsx";
import type { PlanStepRead } from "@corbits-builder/plugin";
import { wording } from "../../../config.ts";
import { ScreenStory, storyScreen, type ScreenState } from "./screen-story.tsx";

const changeDirectionScreen = storyScreen(
  "@corbits-builder/project change-direction",
  project.builder.actions["change-direction"],
  {
    screen: changeDirectionDefinition,
    view: ChangeDirectionView,
    data: undefined,
  },
);
const pluginOffScreen = storyScreen(
  "@corbits-builder/project plugin-off",
  project.builder.actions["plugin-off"],
  { screen: pluginOffDefinition, view: PluginOffView, data: undefined },
);

const handOverScreen = storyScreen(
  "@corbits-builder/project hand-over",
  project.builder.actions["hand-over"],
  { screen: handOverDefinition, view: HandOverView, data: undefined },
);

const setupScreen = storyScreen(
  "@corbits-builder/project setup",
  project.builder.actions["setup"],
  { screen: setupDefinition, view: SetupView, data: undefined },
);

const step = (
  id: string,
  title: string,
  state: PlanStepRead["state"],
): PlanStepRead => ({
  id,
  title,
  plugin: "web-app",
  action: id,
  plan: undefined,
  state,
  summary: undefined,
});

// A plan under way: the brief is done, the look waits for the person, and the rest has not started.
const PLAN: readonly PlanStepRead[] = [
  step("brief", "Write the brief", "done"),
  step("design", "Design the look", "needs_you"),
  step("build-plan", "Write the build plan", "not_started"),
  step("sign-off", "Get stakeholder approval on the build plan", "not_started"),
  step("build", "Build the app", "not_started"),
  step("checks", "Check the app works", "cancelled"),
  step(
    "accounts",
    "Set up sign-in so that customers can keep their past orders, saved addresses and favourite cakes between visits",
    "waiting",
  ),
];

const INSTEAD = "a simple page that emails each bakery order to you.";

// The change of direction for these steps, and the answer given.
const changeDirection = (
  stepIds: string[],
  instead: string,
  agreed: string[] | null,
) => ({
  screen: changeDirectionScreen,
  input: { stepIds, instead },
  project: {},
  plan: PLAN,
  output: { agreed },
});

// Execute reached this plan step while the person had turned its plugin off in Settings.
const pluginOff = (step: string, state: ScreenState) => ({
  screen: pluginOffScreen,
  input: {
    step,
    plugin: "stakeholder-approvals",
    title: "Stakeholder approvals",
  },
  project: {},
  plan: PLAN,
  output: { chose: "skip" },
  state,
});

const meta = {
  title: "Screens/Plugins/Project",
  component: ScreenStory,
  args: {
    ...changeDirection(["design", "build-plan", "build"], INSTEAD, [
      "design",
      "build-plan",
      "build",
    ]),
    state: "open",
  },
} satisfies Meta<typeof ScreenStory>;

export default meta;
type Story = StoryObj<typeof meta>;

/** Three steps the plan still holds are cancelled for the new goal. */
export const ChangeDirection: Story = {};

/** One step stops, with a long title and a long new goal. */
export const ChangeDirectionOneStep: Story = {
  args: changeDirection(
    ["accounts"],
    "guest checkout with just a name, phone number and pickup time, so the shop can start taking Saturday orders this week.",
    ["accounts"],
  ),
};

/**
 * Every step named is done or already cancelled, so there is nothing to stop and only keeping the
 * plan is offered.
 */
export const ChangeDirectionNothingLeft: Story = {
  args: changeDirection(["brief", "checks"], INSTEAD, null),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("button", { name: text.go }),
    ).toBeDisabled();
    await expect(canvas.getByRole("button", { name: text.keep })).toBeEnabled();
  },
};

export const DirectionChanged: Story = {
  args: { state: "answered" },
};

export const PlanKept: Story = {
  args: {
    ...changeDirection(["design", "build-plan", "build"], INSTEAD, null),
    state: "answered",
  },
};

/** A turned-off plugin's plan step: skip it, or type what to do instead. */
export const PluginOff: Story = { args: pluginOff("sign-off", "open") };

/** The step left the plan, so there is nothing to skip. */
export const PluginOffStepGone: Story = {
  args: pluginOff("removed", "open"),
  play: async ({ canvas }) => {
    // The box's panel fades in, so the line is visible once its opening has run.
    await waitFor(() =>
      expect(canvas.getByText(pluginOffText.gone)).toBeVisible(),
    );
    await expect(
      canvas.queryByRole("button", { name: pluginOffText.skip }),
    ).toBeNull();
  },
};

/** The settled line names the step that was skipped. */
export const StepSkipped: Story = {
  args: pluginOff("sign-off", "answered"),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByText(
        pluginOffText.skippedStep("Get stakeholder approval on the build plan"),
      ),
    ).toBeVisible();
  },
};

// Who decides the approvals now, and who decides once the person has answered.
const handOver = (
  decides: "person" | "builder",
  answered: "person" | "builder",
) => ({
  screen: handOverScreen,
  input: { decides },
  project: {},
  output: { decides: answered },
});

/** The person approves each step now: going ahead without asking comes first. */
export const HandOver: Story = { args: handOver("person", "builder") };

/** Builder is going ahead without asking: asking again comes first. */
export const HandOverWhileHandedOver: Story = {
  args: handOver("builder", "person"),
};

/** While the answer is on its way the whole screen is inert. */
export const HandOverSending: Story = {
  args: { ...handOver("person", "builder"), state: "sending" },
};

/** The hub refused the answer: one sentence above the actions. */
export const HandOverRefused: Story = {
  args: { ...handOver("person", "builder"), state: "refused" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: handOverText.goAhead }),
    );
    // The card fades into the prompt box as it opens, so the fault can come before it is shown.
    await waitFor(() =>
      expect(
        canvas.getByText(wording.questions.answerFault.refused),
      ).toBeVisible(),
    );
  },
};

export const HandedOver: Story = {
  args: { ...handOver("person", "builder"), state: "answered" },
};

export const AskingAgain: Story = {
  args: { ...handOver("builder", "person"), state: "answered" },
};

export const HandOverReplied: Story = {
  args: { ...handOver("person", "builder"), state: "replied" },
};

export const HandOverClosed: Story = {
  args: { ...handOver("person", "builder"), state: "closed" },
};

const SETUP_TITLE = "Take card payments for bakery orders";

// Every optional part of a step between them: a detail, a link, a setting, and one that needs the
// app deployed first.
const SETUP_STEPS = [
  {
    instruction: "Create a Stripe account for the bakery",
    link: "https://dashboard.stripe.com/register",
  },
  {
    instruction: "Copy the secret key from the Stripe dashboard",
    detail:
      "Use the test key while you try out Saturday orders, and swap in the live key before the first real customer pays a deposit.",
    link: "https://dashboard.stripe.com/apikeys",
    setting: "STRIPE_SECRET_KEY",
  },
  {
    instruction: "Add the app's order address as a Stripe webhook",
    detail:
      "Stripe tells the app this way when a deposit is paid, so the order shows as paid in the shop's list.",
    link: "https://dashboard.stripe.com/webhooks",
    needsDeployment: true,
    setting: "STRIPE_WEBHOOK_SECRET",
  },
];

// The set-up checklist with these steps, ticked as the draft says, and the answer given.
const setup = (
  steps: readonly Record<string, unknown>[],
  done: number[],
  left: number[],
) => ({
  screen: setupScreen,
  input: { title: SETUP_TITLE, steps },
  project: {},
  draft: { done },
  output: { done, left },
});

/** Nothing ticked yet: Done waits until every step is ticked, and later is always offered. */
export const Setup: Story = {
  args: setup(SETUP_STEPS, [], [1, 2, 3]),
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("button", { name: setupText.done }),
    ).toBeDisabled();
  },
};

/** The first step ticked: Done still waits for the rest. */
export const SetupSomeTicked: Story = {
  args: { ...setup(SETUP_STEPS, [1], [2, 3]), state: "chosen" },
};

/** Every step ticked, so Done is enabled. */
export const SetupAllTicked: Story = {
  args: { ...setup(SETUP_STEPS, [1, 2, 3], []), state: "chosen" },
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("button", { name: setupText.done }),
    ).toBeEnabled();
  },
};

/** A single step with only its instruction. */
export const SetupOneStep: Story = {
  args: setup(
    [{ instruction: "Turn on two-step sign-in for the bakery's email" }],
    [],
    [1],
  ),
};

/** While the answer is on its way the whole screen is inert. */
export const SetupSending: Story = {
  args: { ...setup(SETUP_STEPS, [1, 2, 3], []), state: "sending" },
};

/** The hub refused the answer: one sentence above the actions, the ticks kept. */
export const SetupRefused: Story = {
  args: { ...setup(SETUP_STEPS, [1, 2, 3], []), state: "refused" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: setupText.done }),
    );
    // The card fades into the prompt box as it opens, so the fault can come before it is shown.
    await waitFor(() =>
      expect(
        canvas.getByText(wording.questions.answerFault.refused),
      ).toBeVisible(),
    );
  },
};

export const SetupDone: Story = {
  args: { ...setup(SETUP_STEPS, [1, 2, 3], []), state: "answered" },
};

/** One step done, one left for later, and one that waits for a deployment. */
export const SetupLeftForLater: Story = {
  args: { ...setup(SETUP_STEPS, [1], [2, 3]), state: "answered" },
};

export const SetupReplied: Story = {
  args: { ...setup(SETUP_STEPS, [], [1, 2, 3]), state: "replied" },
};

export const SetupClosed: Story = {
  args: { ...setup(SETUP_STEPS, [], [1, 2, 3]), state: "closed" },
};

/** Two steps wait for a deployment and one is left for later. */
export const SetupWaitingOnDeployment: Story = {
  args: {
    ...setup(
      [
        ...SETUP_STEPS,
        {
          instruction: "Point the bakery's domain at the deployed app",
          needsDeployment: true,
        },
      ],
      [1],
      [2, 3, 4],
    ),
    state: "answered",
  },
};
