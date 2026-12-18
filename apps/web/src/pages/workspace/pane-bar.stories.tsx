import type { Meta, StoryObj } from "@storybook/react-vite";
import { Copy, Download, Layers, Search, Share2 } from "lucide-react";
import { expect, fn } from "storybook/test";
import { writeStoredPreference } from "../../lib/stored-preference.ts";
import { PaneBar, type PaneBarGroup } from "./pane-bar.tsx";

const GROUPS: readonly PaneBarGroup[] = [
  [
    { id: "version", label: "Versions", text: "v3", onSelect: fn() },
    { id: "compare", label: "Compare", onSelect: fn() },
  ],
  [
    { id: "search", label: "Search", icon: <Search />, onSelect: fn() },
    { id: "copy", label: "Copy", icon: <Copy />, onSelect: fn() },
    { id: "download", label: "Download", icon: <Download />, onSelect: fn() },
    { id: "share", label: "Share", icon: <Share2 />, disabled: true },
  ],
];

const screenRow = ["Home", "Orders", "Order", "Settings"].map(
  (name, index) => ({
    id: name,
    label: name,
    text: name,
    active: index === 1,
    onSelect: fn(),
  }),
);

const meta = {
  title: "Components/Workspace/PaneBar",
  component: PaneBar,
  args: { label: "Document actions", groups: GROUPS },
} satisfies Meta<typeof PaneBar>;

export default meta;
type Story = StoryObj<typeof meta>;

const inPane: NonNullable<Story["decorators"]> = [
  (Story) => (
    <div data-slot="panel-pane" style={{ position: "relative", height: 440 }}>
      <Story />
    </div>
  ),
];

export const Docked: Story = {};

export const Floating: Story = {
  args: { floating: true },
  decorators: inPane,
};

export const WithScreens: Story = {
  args: {
    groups: [[{ id: "screens", label: "Screens", row: screenRow }], ...GROUPS],
  },
};

export const FloatingWithScreens: Story = {
  args: { ...WithScreens.args, floating: true },
  decorators: inPane,
};

export const FloatingWithScreensIcon: Story = {
  args: {
    floating: true,
    groups: [
      [{ id: "screens", label: "Screens", icon: <Layers />, row: screenRow }],
      ...GROUPS,
    ],
  },
  decorators: inPane,
  play: async ({ canvas }) => {
    const screens = canvas.getByRole("button", { name: "Screens" });
    await expect(screens).not.toHaveTextContent("Orders");
  },
};

// The key PaneBar stores the viewer's fold choice under.
const FLOATING_KEY = "builder-pane-bar";

export const FloatingFolded: Story = {
  ...Floating,
  beforeEach: () => {
    writeStoredPreference(FLOATING_KEY, "hidden");
    return () => writeStoredPreference(FLOATING_KEY, "shown");
  },
};
