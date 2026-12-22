import { useState } from "react";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { Menu, MenuItem, MenuTrigger } from "@corbits/react-ui/ui/menu";
import { wording } from "../../config.ts";
import { MenuPanel } from "../primitives.tsx";
import {
  ShellHeaderView,
  type ShellHeaderViewProps,
} from "./shell-header.view.tsx";
import { TabActions, TabActionsSlot } from "./tab-actions.tsx";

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
    startingTab: null,
    sidebarToggle: { open: true, onToggle: fn() },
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

/** A question and an approval share a mark, the other states have their own, and the tab's name says which. */
export const ProjectStates: Story = {
  args: {
    tabs: [
      { id: "walks", title: "Dog walking bookings" },
      { id: "bakery", title: "Bakery orders", state: "question" },
      {
        id: "rota",
        title: "Café staff rota with holiday cover and the weekend shifts",
        state: "approval",
      },
      { id: "plants", title: "Plant swap sign-ups", state: "error" },
      { id: "books", title: "Book club", state: "working" },
      { id: "garden", title: "Garden planner", state: "done" },
    ],
  },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("tab", {
        name: wording.shell.tabState.question("Bakery orders"),
      }),
    ).toBeVisible();
  },
};

/** In the desktop app the header is the title bar, and its start is the traffic lights'. */
export const Desktop: Story = { globals: { shell: "desktop" } };

/** The toggle before Home shows and hides the project's sidebar, pressed while it shows. */
export const SidebarToggle: Story = {
  play: async ({ args, canvasElement }) => {
    const toggle = within(canvasElement).getByRole("button", {
      name: wording.shell.hideSidebar,
    });
    await expect(toggle).toHaveAttribute("aria-pressed", "true");
    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    await userEvent.click(toggle);
    await expect(args.sidebarToggle?.onToggle).toHaveBeenCalled();
  },
};

export const SidebarHidden: Story = {
  args: { sidebarToggle: { open: false, onToggle: fn() } },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).getByRole("button", {
        name: wording.shell.showSidebar,
      }),
    ).toHaveAttribute("aria-pressed", "false");
  },
};

/** Home has no sidebar, so the toggle's place is empty and Home stands where it does in a project. */
export const Home: Story = {
  args: { current: "home", selectedTab: null, sidebarToggle: null },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.queryByRole("button", { name: wording.shell.showSidebar }),
    ).toBeNull();
    await expect(
      canvas.queryByRole("button", { name: wording.shell.hideSidebar }),
    ).toBeNull();
    await expect(
      canvas.getByRole("button", { name: wording.shell.home }),
    ).toHaveAttribute("aria-current", "page");
    for (const tab of canvas.getAllByRole("tab"))
      await expect(tab).toHaveAttribute("aria-selected", "false");
  },
};

export const Settings: Story = {
  args: { current: "settings", selectedTab: null, sidebarToggle: null },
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
  args: { current: "home", tabs: [], selectedTab: null, sidebarToggle: null },
};

/** A project starting from home has its tab at once, selected, with nothing to close or act on yet. */
export const StartingProject: Story = {
  args: {
    current: null,
    selectedTab: null,
    startingTab: "Plant swap sign-ups",
  },
  render: (args) => <WithTabActions {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByRole("tab", { name: "Plant swap sign-ups" }),
    ).toHaveAttribute("aria-selected", "true");
    await expect(
      canvas.queryByRole("button", { name: wording.shell.projectActions }),
    ).toBeNull();
  },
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

/** The page's menu, drawn into the selected tab's slot as a project's room draws its own. */
function WithTabActions(args: ShellHeaderViewProps) {
  const [slot, setSlot] = useState<HTMLDivElement | null>(null);
  return (
    <>
      <ShellHeaderView {...args} tabActionsRef={setSlot} />
      <TabActionsSlot value={slot}>
        <TabActions
          menu={(trigger, placement) => (
            <Menu>
              <MenuTrigger asChild>{trigger}</MenuTrigger>
              <MenuPanel {...placement}>
                <MenuItem>{wording.renameProject.action}</MenuItem>
                <MenuItem>{wording.exportProject.action}</MenuItem>
              </MenuPanel>
            </Menu>
          )}
        />
      </TabActionsSlot>
    </>
  );
}

/** Only the selected tab carries the project's actions, after it in the tab order. */
export const ProjectActions: Story = {
  render: (args) => <WithTabActions {...args} />,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const more = canvas.getByRole("button", {
      name: wording.shell.projectActions,
    });
    canvas.getByRole("tab", { name: "Dog walking bookings" }).focus();
    await userEvent.tab();
    await expect(more).toHaveFocus();
    await userEvent.keyboard("{Enter}");
    await expect(
      within(document.body).getByRole("menuitem", {
        name: wording.renameProject.action,
      }),
    ).toBeVisible();
  },
};

export const ProjectActionsDesktop: Story = {
  render: (args) => <WithTabActions {...args} />,
  globals: { shell: "desktop" },
};

/** With no project on screen there is no selected tab, so nothing to act on. */
export const NoProjectActions: Story = {
  args: { current: "home", selectedTab: null, sidebarToggle: null },
  render: (args) => <WithTabActions {...args} />,
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole("button", {
        name: wording.shell.projectActions,
      }),
    ).toBeNull();
  },
};
