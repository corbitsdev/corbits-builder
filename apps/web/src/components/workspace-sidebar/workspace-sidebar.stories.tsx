import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { WorkspaceSidebarView } from "./workspace-sidebar.view.tsx";

const meta = {
  title: "Screens/Shell/WorkspaceSidebar",
  component: WorkspaceSidebarView,
  parameters: { layout: "fullscreen" },
  args: {
    name: "Acme",
    open: true,
    drawer: false,
    current: "newProject",
    needsProvider: false,
    recent: [
      { id: "bakery", title: "Bakery orders" },
      { id: "walks", title: "Dog walking bookings" },
      { id: "rota", title: "Café staff rota" },
    ],
    onToggleSidebar: fn(),
    onNewProject: fn(),
    onConnectModel: fn(),
    onOpenProject: fn(),
    onPreferences: fn(),
    onAbout: fn(),
    onFeedback: fn(),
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

export const Collapsed: Story = { args: { open: false } };

export const Dark: Story = { globals: { mode: "dark" } };
