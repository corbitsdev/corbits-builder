import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { SidebarSurface } from "../../../components/sidebar-shell/sidebar-shell.tsx";
import {
  FilesList,
  type FilesListProps,
  type SidebarFile,
} from "./files-list.tsx";

const file = (id: string, name: string): SidebarFile => ({
  id,
  name,
  opens: id,
  files: [],
});

const group = (
  id: string,
  name: string,
  files: readonly SidebarFile[],
): SidebarFile => ({ id, name, opens: null, files });

const smallFiles = [
  file("problem_brief", "Brief"),
  file("constraints", "Constraints"),
  file("product_requirements", "Requirements"),
  file("design", "Design"),
];

const largeFiles = [
  ...smallFiles,
  file("build_plan", "Build plan"),
  file("user_manual", "User manual"),
  group("photos", "Cake photos", [
    file("photos/birthday.jpg", "birthday.jpg"),
    file("photos/wedding.jpg", "wedding.jpg"),
    file("photos/cupcakes.jpg", "cupcakes.jpg"),
  ]),
  file("menu.pdf", "menu.pdf"),
];

const longNamedFiles = [
  file("problem_brief", "Brief"),
  group("orders", "Wholesale orders from cafés and restaurants, spring", [
    file(
      "orders/standing.xlsx",
      "standing-orders-for-the-saturday-market-and-weekday-deliveries.xlsx",
    ),
  ]),
  file(
    "allergens.pdf",
    "allergen-information-for-every-cake-and-loaf-we-sell.pdf",
  ),
];

function Clickable(args: FilesListProps) {
  const [shown, setShown] = useState(args.shown);
  return (
    <FilesList
      {...args}
      shown={shown}
      onOpen={(tab) => {
        setShown(tab);
        args.onOpen(tab);
      }}
    />
  );
}

const meta = {
  title: "Screens/Workspace/ProjectSidebar/Files",
  component: FilesList,
  args: { files: smallFiles, shown: null, onOpen: fn() },
  render: (args) => (
    <div style={{ width: "var(--rail-width)" }}>
      <SidebarSurface>
        <Clickable {...args} />
      </SidebarSurface>
    </div>
  ),
} satisfies Meta<typeof FilesList>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Small: Story = {
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    const requirements = canvas.getByRole("treeitem", {
      name: "Requirements",
    });
    await userEvent.click(within(requirements).getByText("Requirements"));
    await expect(args.onOpen).toHaveBeenCalledWith("product_requirements");
  },
};

export const Large: Story = {
  args: { files: largeFiles, shown: "build_plan" },
};

export const LargeDark: Story = {
  args: { files: largeFiles, shown: "build_plan" },
  globals: { mode: "dark" },
};

export const LongNames: Story = { args: { files: longNamedFiles } };

export const NoIcons: Story = { args: { files: largeFiles, icons: false } };
