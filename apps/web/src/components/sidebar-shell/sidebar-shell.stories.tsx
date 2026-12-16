import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, userEvent, within } from "storybook/test";
import {
  SidebarScroll,
  SidebarShell,
  SidebarSurface,
} from "./sidebar-shell.tsx";

function Rows({ name, count }: { name: string; count: number }) {
  return (
    <ol style={{ margin: 0, padding: 0, listStyle: "none" }}>
      {Array.from({ length: count }, (_, index) => (
        <li
          key={index}
          style={{
            margin: "2px 0",
            padding: "6px 8px",
            borderRadius: "var(--radius-md)",
            background: "var(--wb-muted)",
            fontSize: "var(--font-size-ui)",
          }}
        >
          {`${name} ${String(index + 1)}`}
        </li>
      ))}
    </ol>
  );
}

const card = (name: string, count: number, scrolls = true) => (
  <SidebarSurface>
    {scrolls ? (
      <SidebarScroll>
        <Rows name={name} count={count} />
      </SidebarScroll>
    ) : (
      <Rows name={name} count={count} />
    )}
  </SidebarSurface>
);

const meta = {
  title: "Screens/Workspace/ProjectSidebar/Shell",
  component: SidebarShell,
  parameters: { layout: "fullscreen" },
  args: {
    label: "Sidebar",
    open: true,
    drawer: false,
    onDismiss: fn(),
    children: (
      <>
        {card("Plan", 4)}
        {card("Files", 4)}
        {card("Section", 2, false)}
      </>
    ),
  },
  render: (args) => (
    <div
      style={{
        position: "relative",
        display: "flex",
        height: "100vh",
        padding: 6,
        boxSizing: "border-box",
        background: "var(--wb-background)",
      }}
    >
      <SidebarShell {...args} />
    </div>
  ),
} satisfies Meta<typeof SidebarShell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Short: Story = {};

export const ShortDark: Story = { globals: { mode: "dark" } };

/** Each tall part scrolls inside itself; the sections part keeps its size. */
export const Tall: Story = {
  args: {
    children: (
      <>
        {card("Plan", 40)}
        {card("Files", 40)}
        {card("Section", 2, false)}
      </>
    ),
  },
};

/** Hidden, it is out of the reading and the tab order. */
export const Hidden: Story = {
  args: { open: false },
  play: async ({ canvasElement }) => {
    await expect(
      within(canvasElement).queryByRole("complementary", { name: "Sidebar" }),
    ).toBeNull();
  },
};

/** An open drawer goes away on Escape. */
export const Drawer: Story = {
  args: { drawer: true },
  globals: { viewport: { value: "mobile1" } },
  play: async ({ args }) => {
    await userEvent.keyboard("{Escape}");
    await expect(args.onDismiss).toHaveBeenCalled();
  },
};
