import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { SidebarSections } from "./sidebar-sections.tsx";

const meta = {
  title: "Screens/Workspace/ProjectSidebar/Sections",
  component: SidebarSections,
  args: {
    sections: [
      {
        id: "app",
        label: "Live app",
        icon: "monitor-play",
        selected: false,
      },
      {
        id: "user_manual",
        label: "User manual",
        icon: "book-open",
        selected: false,
      },
    ],
    onOpen: fn(),
  },
  decorators: [
    (Story) => (
      <div style={{ width: "var(--rail-width)" }}>
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof SidebarSections>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const Selected: Story = {
  args: {
    sections: [
      { id: "app", label: "Live app", icon: "monitor-play", selected: true },
      {
        id: "user_manual",
        label: "User manual",
        icon: "book-open",
        selected: false,
      },
    ],
  },
};

export const WithoutIcons: Story = {
  args: {
    sections: [{ id: "notes", label: "Stakeholder notes", selected: false }],
  },
};
