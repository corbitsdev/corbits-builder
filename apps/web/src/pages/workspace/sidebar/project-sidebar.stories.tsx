import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import feedback from "../../../components/feedback-dialog/feedback-dialog.stories.tsx";
import { wording } from "../../../config.ts";
import filesList from "./files-list.stories.tsx";
import planTimeline from "./plan-timeline.stories.tsx";
import { ProjectSidebarView } from "./project-sidebar.view.tsx";
import sidebarSections from "./sidebar-sections.stories.tsx";

const meta = {
  title: "Screens/Workspace/ProjectSidebar",
  component: ProjectSidebarView,
  parameters: { layout: "fullscreen" },
  args: {
    open: true,
    drawer: false,
    plan: planTimeline.args,
    files: filesList.args,
    sections: sidebarSections.args,
    onDismiss: fn(),
    feedback: {
      dialog: { ...feedback.args, open: false, onOpenChange: fn() },
      environment: { copied: false, onCopy: fn() },
    },
  },
  decorators: [
    (Story) => (
      <div
        style={{
          position: "relative",
          display: "flex",
          height: "100vh",
          background: "var(--wb-background)",
        }}
      >
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof ProjectSidebarView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.feedback.open,
      }),
    );
    await expect(args.feedback?.dialog.onOpenChange).toHaveBeenCalledWith(true);
  },
};

/** While the project is still opening there is no form to open, so no Feedback button. */
export const NoFeedbackForm: Story = { args: { feedback: undefined } };

export const NewProject: Story = {
  args: {
    plan: { ...planTimeline.args, plan: [] },
    files: undefined,
    sections: undefined,
  },
};

export const Hidden: Story = { args: { open: false } };

export const Drawer: Story = { args: { drawer: true } };

export const Dark: Story = { globals: { mode: "dark" } };
