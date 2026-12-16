import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { wording } from "../../config.ts";
import { ShellHeaderView } from "./shell-header.view.tsx";

const meta = {
  title: "Screens/Shell/Header",
  component: ShellHeaderView,
  parameters: { layout: "fullscreen" },
  args: {
    current: null,
    tabs: [
      { id: "bakery", title: "Bakery orders" },
      { id: "walks", title: "Dog walking bookings" },
      {
        id: "rota",
        title: "Café staff rota with holiday cover and the weekend shifts",
      },
    ],
    selectedTab: "walks",
    onHome: fn(),
    onSettings: fn(),
    onSelectTab: fn(),
    onCloseTab: fn(),
  },
} satisfies Meta<typeof ShellHeaderView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const OpenProjects: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("tab", { name: "Dog walking bookings" }),
    ).toHaveAttribute("aria-selected", "true");
    await userEvent.click(canvas.getByRole("tab", { name: "Bakery orders" }));
    await expect(args.onSelectTab).toHaveBeenCalledWith("bakery");
  },
};

export const OpenProjectsDark: Story = { globals: { mode: "dark" } };

/** In the desktop app the header is the title bar, and its start is the traffic lights'. */
export const Desktop: Story = { globals: { shell: "desktop" } };

export const Home: Story = {
  args: { current: "home", selectedTab: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("button", { name: wording.shell.home }),
    ).toHaveAttribute("aria-current", "page");
    for (const tab of canvas.getAllByRole("tab"))
      await expect(tab).toHaveAttribute("aria-selected", "false");
  },
};

export const Settings: Story = {
  args: { current: "settings", selectedTab: null },
  play: async ({ args, canvasElement }) => {
    const settings = within(canvasElement).getByRole("button", {
      name: wording.shell.settings,
    });
    await expect(settings).toHaveAttribute("aria-current", "page");
    await userEvent.click(settings);
    await expect(args.onSettings).toHaveBeenCalled();
  },
};

export const NoOpenProjects: Story = {
  args: { current: "home", tabs: [], selectedTab: null },
};

/** Delete closes the focused tab; the close button is for the pointer and out of the tab order. */
export const ClosesFromTheKeyboard: Story = {
  play: async ({ args, canvasElement }) => {
    within(canvasElement)
      .getByRole("tab", { name: "Dog walking bookings" })
      .focus();
    await userEvent.keyboard("{Delete}");
    await expect(args.onCloseTab).toHaveBeenCalledWith("walks");
  },
};
