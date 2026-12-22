import type { Meta, StoryObj } from "@storybook/react-vite";
import { fn } from "storybook/test";
import { ImportDialog } from "./import-dialog.view.tsx";
import type { ImportReview } from "./projects.types.ts";

const folder: Extract<ImportReview, { source: "folder" }> = {
  source: "folder",
  reading: {
    title: "Bakery storefront",
    folderName: "bakery-storefront",
    code: { files: 24, size: "148 KB" },
    found: ["Brief", "Design notes"],
    toWrite: ["Plan"],
    empty: false,
    warnings: ["Skipped node_modules/ automatically."],
    leaveOut: [
      { path: ".env.local", reason: "looks like a secret", leftOut: true },
    ],
  },
  onLeaveOut: fn(),
  onImport: fn(),
  onCancel: fn(),
};

const meta = {
  title: "Screens/Projects/Import dialog",
  component: ImportDialog,
  args: { review: folder, busy: false },
} satisfies Meta<typeof ImportDialog>;

export default meta;
type Story = StoryObj<typeof meta>;

/** An export file whose documents are marked approved. */
export const ExportWithApprovals: Story = {
  args: {
    review: {
      source: "export",
      fileName: "bakery-storefront.zip",
      documents: ["Problem brief", "Product requirements"],
      onImport: fn(),
      onCancel: fn(),
    },
  },
};

export const Folder: Story = {};

/** A file was ticked or unticked, so the folder is being read again. */
export const FolderReadAgain: Story = { args: { busy: true } };

export const FolderWithNothing: Story = {
  args: {
    review: {
      ...folder,
      reading: {
        ...folder.reading,
        code: null,
        found: [],
        empty: true,
        warnings: [],
        leaveOut: [],
      },
    },
  },
};
