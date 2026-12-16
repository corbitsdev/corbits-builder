import type { Meta, StoryObj } from "@storybook/react-vite";
import { expect, fn, within } from "storybook/test";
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

const moreCards = (filesCount: number) => (
  <>
    {card("Files", filesCount)}
    {card("Section", 2, false)}
  </>
);

const header = (
  <div
    style={{
      height: "2.25rem",
      padding: "0 var(--space-2)",
      display: "flex",
      alignItems: "center",
      fontSize: "var(--font-size-ui)",
      fontWeight: 600,
    }}
  >
    Header
  </div>
);

const meta = {
  title: "Screens/Workspace/ProjectSidebar/Shell",
  component: SidebarShell,
  parameters: { layout: "fullscreen" },
  args: {
    label: "Sidebar",
    open: true,
    drawer: false,
    header,
    surfaces: card("Plan", 4),
    more: moreCards(4),
    onToggle: fn(),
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
      <SidebarShell {...args} />
    </div>
  ),
} satisfies Meta<typeof SidebarShell>;

export default meta;
type Story = StoryObj<typeof meta>;

export const BothShort: Story = {};

/** The top card takes the room the short cards leave, and scrolls. */
export const TopTall: Story = { args: { surfaces: card("Plan", 40) } };

export const BottomTall: Story = { args: { more: moreCards(40) } };

/** Each tall card scrolls inside itself; the title, sections card and toggle keep their size. */
export const BothTall: Story = {
  args: { surfaces: card("Plan", 40), more: moreCards(40) },
};

export const NoTop: Story = { args: { surfaces: null } };

/** Nothing comes in on expanding, so there is no toggle. */
export const NoMore: Story = {
  args: { more: null },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("button")).toBeNull();
  },
};

/** A collapsed drawer hides the top card, so the toggle stays to bring it back. */
export const NoMoreDrawer: Story = {
  args: { more: null, drawer: true, open: false },
  globals: { viewport: "mobile1" },
  play: async ({ canvasElement }) => {
    const toggle = within(canvasElement).getByRole("button", {
      expanded: false,
    });
    const controls = toggle.getAttribute("aria-controls") ?? "";
    await expect(controls).not.toBe("");
    for (const id of controls.split(" "))
      await expect(document.getElementById(id)).not.toBeNull();
  },
};

export const NothingDrawer: Story = {
  args: { more: null, surfaces: null, drawer: true, open: false },
  globals: { viewport: "mobile1" },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("button")).toBeNull();
  },
};

export const Collapsed: Story = { args: { open: false } };

export const CollapsedDark: Story = {
  args: { open: false },
  globals: { mode: "dark" },
};
