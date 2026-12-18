import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { wording } from "../../../config.ts";
import { StatusPill } from "./status-pill.tsx";

const pill = wording.promptBox.pill;

const meta = {
  title: "Screens/Workspace/Status pill",
  component: StatusPill,
  args: {
    state: "ready",
    label: "Problem brief is ready",
    action: pill.open,
    onPress: fn(),
  },
} satisfies Meta<typeof StatusPill>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Ready: Story = {};

export const Working: Story = {
  args: {
    state: "working",
    label: "Writing the Problem brief",
    action: undefined,
  },
};

export const AppRunning: Story = {
  args: { state: "running", label: "The app is running" },
};

export const Failed: Story = {
  args: {
    state: "failed",
    label: "The build stopped before finishing",
    action: wording.promptBox.status.tryAgain,
  },
};

export const AppFailed: Story = {
  args: { state: "failed", label: wording.promptBox.status.appFailed },
};

export const CommentsWorking: Story = {
  args: {
    state: "commentsWorking",
    label: "Working on 3 comments",
    action: undefined,
  },
};

export const CommentsDone: Story = {
  args: {
    state: "commentsDone",
    label: "3 comments done · Version 3",
    action: pill.seeChanges,
  },
};
