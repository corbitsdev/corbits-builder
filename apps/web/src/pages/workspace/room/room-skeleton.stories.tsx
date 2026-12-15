import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn } from "storybook/test";
import { wording } from "../../../config.ts";
import { RoomFault, RoomSkeleton } from "./room-skeleton.tsx";

const meta = {
  title: "Components/Workspace/Room",
  component: RoomSkeleton,
  parameters: { layout: "fullscreen" },
  args: {
    title: "Weather dashboard",
    sidebar: {
      open: true,
      drawer: false,
      onToggleSidebar: fn(),
      onHome: fn(),
      onPreferences: fn(),
    },
  },
  decorators: [
    (Story) => (
      <div
        style={{ height: "100vh", display: "flex", flexDirection: "column" }}
      >
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof RoomSkeleton>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Loading: Story = {
  play: async ({ canvas }) => {
    await expect(canvas.getByRole("status")).toHaveTextContent(
      wording.message.projectLoading("Weather dashboard"),
    );
  },
};

export const LoadingLongTitle: Story = {
  args: {
    title:
      "Can you build me a calculator app that I can use and also which helps me track expenses daily and hit some target goal",
  },
};

export const OpeningNewProject: Story = {
  args: {
    title: "Bakery orders",
    opening: "I run a small bakery and we lose cake orders taken by phone.",
  },
};

export const LoadingSidebarCollapsed: Story = {
  args: {
    sidebar: {
      open: false,
      drawer: false,
      onToggleSidebar: fn(),
      onHome: fn(),
      onPreferences: fn(),
    },
  },
};

export const LoadingDark: Story = { globals: { mode: "dark" } };

export const Fault: StoryObj<typeof RoomFault> = {
  args: { onRetry: fn() },
  render: (args) => <RoomFault {...args} />,
};
