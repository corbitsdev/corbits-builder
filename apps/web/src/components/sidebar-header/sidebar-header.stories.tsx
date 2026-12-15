import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import { wording } from "../../config.ts";
import { ProjectMenuView } from "../../pages/project-menu.view.tsx";
import { SidebarSurface } from "../sidebar-shell/sidebar-shell.tsx";
import { SidebarHeader } from "./sidebar-header.tsx";

const words = wording.projectShell;

const meta = {
  title: "Screens/Workspace/ProjectSidebar/Header",
  component: SidebarHeader,
  args: {
    title: "Bakery orders",
    onHome: fn(),
    onPreferences: fn(),
  },
  render: (args) => (
    <div style={{ width: "var(--rail-width)" }}>
      <SidebarSurface>
        <SidebarHeader {...args} />
      </SidebarSurface>
    </div>
  ),
} satisfies Meta<typeof SidebarHeader>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NameOnly: Story = {};

export const NameOnlyDark: Story = { globals: { mode: "dark" } };

export const NameMenu: Story = {
  args: {
    titleMenu: (trigger, placement) => (
      <ProjectMenuView
        trigger={trigger}
        align="start"
        side="bottom"
        {...placement}
        archived={false}
        shipped={false}
        onRename={fn()}
        onExport={fn()}
        onToggleShipped={fn()}
        onToggleArchived={fn()}
        renameDialog={null}
        exportDialog={null}
      />
    ),
  },
  play: async ({ canvasElement }) => {
    within(canvasElement)
      .getByRole("button", { name: "Bakery orders", expanded: false })
      .focus();
    await userEvent.keyboard("{Enter}");
    await expect(
      within(document.body).getByRole("menuitem", { name: "Rename" }),
    ).toBeVisible();
  },
};

export const MarkMenu: Story = {
  play: async ({ args, canvasElement }) => {
    within(canvasElement).getByRole("button", { name: words.menu }).focus();
    await userEvent.keyboard("{Enter}");
    const menu = within(document.body);
    await expect(
      menu.getByRole("menuitem", { name: wording.settings.tab.preferences }),
    ).toBeVisible();
    await userEvent.click(
      menu.getByRole("menuitem", { name: words.backToProjects }),
    );
    await expect(args.onHome).toHaveBeenCalled();
  },
};
