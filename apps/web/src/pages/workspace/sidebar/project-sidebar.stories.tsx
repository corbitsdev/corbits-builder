import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import filesList from "./files-list.stories.tsx";
import planTimeline from "./plan-timeline.stories.tsx";
import { ProjectSidebarView } from "./project-sidebar.view.tsx";
import sidebarSections from "./sidebar-sections.stories.tsx";

const meta = {
  title: "Screens/Workspace/ProjectSidebar",
  component: ProjectSidebarView,
  parameters: { layout: "fullscreen" },
  args: {
    project: "Bakery orders",
    open: true,
    drawer: false,
    plan: planTimeline.args,
    files: filesList.args,
    sections: sidebarSections.args,
    onToggleSidebar: fn(),
    onHome: fn(),
    onPreferences: fn(),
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

export const Default: Story = {};

export const NewProject: Story = {
  args: {
    plan: { ...planTimeline.args, plan: [] },
    files: undefined,
    sections: undefined,
  },
};

export const Collapsed: Story = { args: { open: false } };

export const Drawer: Story = { args: { drawer: true } };

export const Dark: Story = { globals: { mode: "dark" } };
