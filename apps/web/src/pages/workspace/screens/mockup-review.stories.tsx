import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect } from "storybook/test";
import designer from "@plugins/designer/package.json";
import definition, {
  offerOf,
  text,
} from "@plugins/designer/src/review/definition.ts";
import View from "@plugins/designer/src/review/view.tsx";
import { wording } from "../../../config.ts";
import { sampleDesign } from "../design/sample-design.ts";
import { OverTheBox } from "./over-the-box.testing.tsx";
import {
  fullHeight,
  ScreenStory,
  storyScreen,
  storySupplies,
} from "./screen-story.tsx";

const comment = {
  text: "Make the order list easier to scan.",
  at: {
    page: "index.html",
    screen: "orders",
    state: "populated",
    testid: "orders-list",
    tag: "ul",
    box: [24, 96, 480, 64],
  },
};
const SEND = wording.questions.cancel;
const SAMPLE_STATES = 3;
const ADDED_SCREEN = {
  "designs/screens/receipt.html":
    '<section data-screen="receipt"><h1>Receipt</h1></section>',
};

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
  decorators: [fullHeight],
} satisfies Meta<typeof ScreenStory>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Open: Story = {};
/** The page lists every state, and Approve answers with the version and option shown. */
export const ApproveFromPage: Story = {
  play: async ({ canvas, canvasElement, userEvent }) => {
    await canvas.findByRole("button", { name: "Empty" });
    await expect(
      canvasElement.querySelectorAll('[data-slot="review-state"]'),
    ).toHaveLength(SAMPLE_STATES);
    const design = storySupplies.design;
    if (design === null) throw new Error("The story supplies a design.");
    await expect(offerOf(design, []).accept).toEqual({
      output: {
        decision: "approved",
        version: 2,
        option: "design-option-2",
        comments: [],
      },
    });
    await userEvent.click(canvas.getByRole("button", { name: "Approve" }));
    await expect(await canvas.findByText(text.approved)).toBeVisible();
  },
};
/** The designer files a new screen while the page is open, and the page gains its tile. */
export const FilesChange: Story = {
  render: function FilesChange(args) {
    const [files, setFiles] = useState(sampleDesign);
    const design = {
      files,
      version: 2,
      approval: { option: "design-option-2" },
    };
    return (
      <>
        <button
          type="button"
          onClick={() => setFiles({ ...sampleDesign, ...ADDED_SCREEN })}
        >
          File a screen
        </button>
        <ScreenStory {...args} supplies={{ ...storySupplies, design }} />
      </>
    );
  },
  play: async ({ canvas, canvasElement, userEvent }) => {
    await canvas.findByRole("button", { name: "Empty" });
    await userEvent.click(
      canvas.getByRole("button", { name: "File a screen" }),
    );
    await expect(
      await canvas.findByRole("button", { name: "Receipt" }),
    ).toBeVisible();
    await expect(
      canvasElement.querySelectorAll('[data-slot="review-state"]'),
    ).toHaveLength(SAMPLE_STATES + 1);
  },
};
/** One state enlarged from the page, named for the state its frame shows. */
export const StateEnlarged: Story = {
  args: { state: "chosen" },
  play: async ({ canvas, userEvent }) => {
    const [populated] = await canvas.findAllByRole("button", {
      name: "Populated",
    });
    if (populated === undefined) throw new Error("No Populated state.");
    await userEvent.click(populated);
    await expect(
      await canvas.findByRole("heading", { name: "Orders · Populated" }),
    ).toBeVisible();
  },
};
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

/** Tagging is on in an enlarged state: the bar says to click a place to pin a comment. */
export const Tagging: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Empty" }));
    await userEvent.click(
      await canvas.findByRole("button", { name: text.tag }),
    );
    await expect(await canvas.findByText(text.tagHint)).toBeVisible();
  },
};

/** The prompt box's hint names the comment tool until it is on, then says to click the design. */
export const BoxHint: Story = {
  args: { draft: { comments: [] } },
  render: OverTheBox,
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(await canvas.findByRole("button", { name: "Empty" }));
    const words = canvas.getByRole("textbox");
    const off = words.getAttribute("placeholder");
    await userEvent.click(
      await canvas.findByRole("button", { name: text.tag }),
    );
    await expect(words.getAttribute("placeholder")).not.toBe(off);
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
    await userEvent.click(await canvas.findByRole("button", { name: "Empty" }));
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
