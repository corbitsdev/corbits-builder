import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect } from "storybook/test";
import designer from "@plugins/designer/package.json";
import definition, { text } from "@plugins/designer/src/review/definition.ts";
import View from "@plugins/designer/src/review/view.tsx";
import { wording } from "../../../config.ts";
import { ScreenStory, storyScreen, storySupplies } from "./screen-story.tsx";

const comment = {
  text: "Make the order list easier to scan.",
  at: {
    page: "index.html",
    screen: "orders",
    state: "populated",
    tag: "ul",
    box: [24, 96, 480, 64],
  },
};
const SEND = wording.questions.cancel;

const screen = storyScreen(
  "@corbits-builder/designer review",
  designer.builder.actions["review"],
  {
    screen: definition,
    view: View,
    data: undefined,
  },
);

// In the plugin space beside the room's main area.
const meta = {
  title: "Screens/Plugins/MockupReview",
  component: ScreenStory,
  parameters: { layout: "fullscreen" },
  args: {
    screen,
    state: "open",
    input: { note: "The second round, with the order list tightened." },
    project: {},
    draft: { comments: [comment] },
    output: { decision: "changes", version: 2, comments: [comment] },
  },
  decorators: [
    (Story) => (
      <div
        style={{
          height: "100vh",
          display: "flex",
          flexDirection: "column",
          padding: 16,
        }}
      >
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ScreenStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};
/** Before there is a design the screen says so, and there is nothing to approve. */
export const NoDesign: Story = {
  args: { supplies: { ...storySupplies, design: null } },
  play: async ({ canvas }) => {
    await expect(await canvas.findByText(text.noDesign)).toBeVisible();
    await expect(canvas.queryByRole("button")).toBeNull();
  },
};
export const Chosen: Story = { args: { state: "chosen" } };
/** While the answer is on its way the whole screen is inert. */
export const Sending: Story = { args: { state: "sending" } };
/** The hub refused the answer: one sentence above the actions, the choice kept. */
export const Refused: Story = {
  args: { state: "refused" },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: SEND }));
    await expect(
      await canvas.findByText(wording.questions.answerFault.refused),
    ).toBeVisible();
  },
};
export const Answered: Story = {
  args: { state: "answered" },
};
export const Replied: Story = {
  args: { state: "replied" },
};
export const Closed: Story = {
  args: { state: "closed" },
};
/** This interface has no view for the screen. */
export const NotInstalled: Story = {
  args: { state: "missing" },
};

/** Tagging is on: the bar says to click a place to pin a comment. */
export const Tagging: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: text.tag }),
    );
    await expect(await canvas.findByText(text.tagHint)).toBeVisible();
  },
};

/** A second round: what the designer said of it, and the comments sent on the last one. */
export const LastRound: Story = {
  args: {
    supplies: {
      ...storySupplies,
      earlierAnswer: { decision: "changes", version: 1, comments: [comment] },
    },
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      await canvas.findByRole("button", { name: text.about }),
    );
    await expect(await canvas.findByText(text.lastRound)).toBeVisible();
  },
};

export const Approved: Story = {
  args: {
    state: "answered",
    output: {
      decision: "approved",
      version: 2,
      option: "design-option-2",
      comments: [],
    },
  },
};

/** Changes asked for in words alone, with no pinned comment. */
export const ChangesWithoutComments: Story = {
  args: {
    state: "answered",
    output: {
      decision: "changes",
      version: 2,
      comments: [],
      message: "Make the headings bolder.",
    },
  },
};
