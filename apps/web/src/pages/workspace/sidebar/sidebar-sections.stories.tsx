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
        label: "Preview",
        icon: { sidebar: "monitor-play" },
        status: "success",
        group: "live",
        selected: false,
      },
      // A plugin surface with a status: its label, its icon and a dot in its tone.
      {
        id: "plugin-publish-published",
        label: "Publish changes",
        ariaLabel: "Publish: Publish changes",
        icon: { status: "cloud-upload" },
        status: "warning",
        group: "live",
        selected: false,
      },
      {
        id: "user_manual",
        label: "User manual",
        icon: { sidebar: "book-open" },
        group: "more",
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
      {
        id: "app",
        label: "Live app",
        icon: { sidebar: "monitor-play" },
        selected: true,
      },
      {
        id: "user_manual",
        label: "User manual",
        icon: { sidebar: "book-open" },
        selected: false,
      },
    ],
  },
};

/**
 * Every plugin surface has a row: with a status, where it stands; without one, its tab's name and
 * the mark of a plugin's tab.
 */
export const PluginStatuses: Story = {
  args: {
    sections: [
      {
        id: "plugin-publish-published",
        label: "Published",
        icon: { status: "cloud-check" },
        status: "success",
        group: "live",
        selected: true,
      },
      {
        id: "plugin-server-status",
        label: "Take-down failed",
        icon: { status: "cloud-alert" },
        status: "destructive",
        group: "live",
        selected: false,
      },
      {
        id: "plugin-host-keep",
        label: "Keep your app",
        icon: { status: "cloud-upload" },
        status: "needs_you",
        group: "live",
        selected: false,
      },
      {
        id: "plugin-stakeholder-approvals-rounds",
        label: "Approvals",
        icon: { status: undefined },
        status: "neutral",
        group: "live",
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
