import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { wording } from "../../config.ts";
import feedback from "../feedback-dialog/feedback-dialog.stories.tsx";
import { WorkspaceSidebarView } from "./workspace-sidebar.view.tsx";

const meta = {
  title: "Screens/Shell/WorkspaceSidebar",
  component: WorkspaceSidebarView,
  parameters: { layout: "fullscreen" },
  args: {
    open: true,
    drawer: false,
    current: "newProject",
    needsProvider: false,
    recent: [
      { id: "bakery", title: "Bakery orders" },
      { id: "walks", title: "Dog walking bookings" },
      { id: "rota", title: "Café staff rota" },
    ],
    onDismiss: fn(),
    onNewProject: fn(),
    onConnectModel: fn(),
    onOpenProject: fn(),
    feedback: { ...feedback.args, open: false, onOpenChange: fn() },
  },
  render: (args) => (
    <div
      style={{
        position: "relative",
        display: "flex",
        height: "100vh",
        background: "var(--wb-background)",
      }}
    >
      <WorkspaceSidebarView {...args} />
    </div>
  ),
} satisfies Meta<typeof WorkspaceSidebarView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const NoModelConnected: Story = { args: { needsProvider: true } };

export const NoRecentProjects: Story = { args: { recent: [] } };

export const OnLibrary: Story = { args: { current: "library" } };

export const Hidden: Story = { args: { open: false } };

export const Dark: Story = { globals: { mode: "dark" } };

/** With no host flow of its own, Feedback opens the technical feedback form. */
export const FeedbackForm: Story = {
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.feedback.open,
      }),
    );
    await expect(args.feedback?.onOpenChange).toHaveBeenCalledWith(true);
  },
};

/** A host's own feedback flow takes the place of the form. */
export const HostFeedback: Story = {
  args: { onFeedback: fn() },
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.feedback.open,
      }),
    );
    await expect(args.onFeedback).toHaveBeenCalledTimes(1);
    await expect(args.feedback?.onOpenChange).not.toHaveBeenCalled();
  },
};
