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
    feedback: {
      dialog: { ...feedback.args, open: false, onOpenChange: fn() },
      environment: { copied: false, onCopy: fn() },
    },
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

export const Hidden: Story = { args: { open: false } };

export const Dark: Story = { globals: { mode: "dark" } };

/** Feedback opens the technical feedback form. */
export const FeedbackForm: Story = {
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.feedback.open,
      }),
    );
    await expect(args.feedback?.dialog.onOpenChange).toHaveBeenCalledWith(true);
  },
};
