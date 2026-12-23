import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen } from "storybook/test";
import { Button } from "../components/primitives.tsx";
import { wording } from "../config.ts";
import type {
  DeleteDialogViewProps,
  ExportDialogViewProps,
  RenameDialogViewProps,
} from "./project-menu.types.ts";
import {
  DeleteDialogView,
  ExportDialogView,
  ProjectMenuView,
  RenameDialogView,
} from "./project-menu.view.tsx";

function Rename(args: RenameDialogViewProps) {
  const [name, setName] = useState(args.name);
  return <RenameDialogView {...args} name={name} onNameChange={setName} />;
}

const rename: RenameDialogViewProps = {
  name: "Bakery orders",
  onNameChange: fn(),
  canSave: false,
  saving: false,
  onSave: fn(),
  onClose: fn(),
};

const exporting: ExportDialogViewProps = {
  loading: false,
  failure: null,
  sections: [
    { section: "planning", available: true, chosen: true },
    { section: "design", available: true, chosen: true },
    { section: "build", available: false, chosen: false },
  ],
  onChoose: fn(),
  onExport: fn(),
  onClose: fn(),
};

const words = wording.deleteProject;
const FOLDER = "~/Builder/bakery-orders";

const TAKE_DOWN = {
  key: "take-down",
  statement:
    "Take down what is published at https://bakery-orders.acme.workers.dev. Your app stops answering at its address. What people entered in the app stays in your Cloudflare account.",
};
const TEMPORARY = {
  key: "temporary",
  statement:
    "The app at https://bakery-orders.example.workers.dev is on a temporary Cloudflare account. Cloudflare removes it at 14:30 GMT+2 on 4 January unless you keep it.",
};

const deleting: DeleteDialogViewProps = {
  title: "Bakery orders",
  loading: false,
  consequences: [words.folderGoes, words.folderStays(FOLDER)],
  before: [],
  cannotDo: [],
  canDelete: true,
  deleting: false,
  start: null,
  failure: null,
  onDelete: fn(),
  onClose: fn(),
};

const start = { restores: false, starting: false, onStart: fn() };

/** Something is left that Builder can do first, so the dialog offers to start. */
const blocked: DeleteDialogViewProps = {
  ...deleting,
  before: [TAKE_DOWN],
  start,
};

const meta = {
  title: "Screens/Projects/Menu",
  component: ProjectMenuView,
  args: {
    trigger: <Button>Bakery orders</Button>,
    align: "start",
    side: "bottom",
    sideOffset: 4,
    archived: false,
    shipped: false,
    onRename: fn(),
    onExport: fn(),
    onToggleShipped: fn(),
    onToggleArchived: fn(),
    onDelete: fn(),
    asksBeforeDelete: true,
    onCancelRemoval: null,
    renameDialog: null,
    exportDialog: null,
    deleteDialog: null,
  },
} satisfies Meta<typeof ProjectMenuView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Active: Story = {};

export const Shipped: Story = { args: { shipped: true } };

/** An archived project offers to restore it in place of archiving. */
export const Archived: Story = { args: { archived: true } };

export const Renaming: Story = {
  args: { renameDialog: <Rename {...rename} /> },
};

export const Renamed: Story = {
  args: {
    renameDialog: <Rename {...rename} name="Bakery order list" canSave />,
  },
};

export const SavingName: Story = {
  args: {
    renameDialog: (
      <Rename {...rename} name="Bakery order list" canSave saving />
    ),
  },
};

export const Export: Story = {
  args: { exportDialog: <ExportDialogView {...exporting} /> },
};

export const ExportReading: Story = {
  args: {
    exportDialog: (
      <ExportDialogView
        {...exporting}
        loading
        sections={exporting.sections.map(({ section }) => ({
          section,
          available: false,
          chosen: false,
        }))}
      />
    ),
  },
};

export const ExportCheckFailed: Story = {
  args: {
    exportDialog: (
      <ExportDialogView
        {...exporting}
        failure={`Only the documents can be offered: ${wording.auth.unreachable}`}
        sections={[
          { section: "planning", available: true, chosen: true },
          { section: "design", available: false, chosen: false },
          { section: "build", available: false, chosen: false },
        ]}
      />
    ),
  },
};

export const ShippedMenu: Story = {
  args: { shipped: true },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Bakery orders" }),
    );
    await screen.findByRole("menuitem", { name: wording.action.reopen });
  },
};

/** A started removal can be cancelled, and deleting still asks. */
export const RemovingMenu: Story = {
  args: { onCancelRemoval: fn() },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Bakery orders" }),
    );
    await screen.findByRole("menuitem", { name: `${wording.action.delete}…` });
    await userEvent.click(
      screen.getByRole("menuitem", { name: wording.removal.cancel }),
    );
    await expect(args.onCancelRemoval).toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", { name: "Bakery orders" }),
    );
  },
};

/** Ready to delete, the project goes without asking again. */
export const ReadyToDeleteMenu: Story = {
  args: { onCancelRemoval: fn(), asksBeforeDelete: false },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Bakery orders" }),
    );
    await screen.findByRole("menuitem", { name: words.confirm });
  },
};

/** Archive picked once: the menu asks again before the project is put away. */
export const ConfirmArchive: Story = {
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: "Bakery orders" }),
    );
    await userEvent.click(
      await screen.findByRole("menuitem", {
        name: `${wording.action.archive}…`,
      }),
    );
    await screen.findByRole("menuitem", {
      name: wording.action.confirmArchive,
    });
  },
};

export const Delete: Story = {
  args: { deleteDialog: <DeleteDialogView {...deleting} /> },
};

/** Something is left that an action can clear, and something none can. */
export const DeleteBlocked: Story = {
  args: {
    deleteDialog: <DeleteDialogView {...blocked} cannotDo={[TEMPORARY]} />,
  },
  play: async ({ userEvent }) => {
    await screen.findByText(words.anywayLeaves);
    await userEvent.click(
      await screen.findByRole("button", { name: words.confirmAnyway }),
    );
    await expect(deleting.onDelete).toHaveBeenCalled();
    await userEvent.click(screen.getByRole("button", { name: words.start }));
    await expect(start.onStart).toHaveBeenCalled();
  },
};

export const DeleteBlockedByTakeDown: Story = {
  args: { deleteDialog: <DeleteDialogView {...blocked} /> },
};

/** Nothing here can be cleared by an action, so there is nothing to start. */
export const DeleteBlockedBeyondBuilder: Story = {
  args: {
    deleteDialog: <DeleteDialogView {...deleting} cannotDo={[TEMPORARY]} />,
  },
  play: async () => {
    await screen.findByRole("button", { name: words.confirmAnyway });
    await expect(
      screen.queryByRole("button", { name: words.start }),
    ).not.toBeInTheDocument();
  },
};

export const DeleteBlockedArchived: Story = {
  args: {
    deleteDialog: (
      <DeleteDialogView {...blocked} start={{ ...start, restores: true }} />
    ),
  },
};

export const StartingRemoval: Story = {
  args: {
    deleteDialog: (
      <DeleteDialogView {...blocked} start={{ ...start, starting: true }} />
    ),
  },
};

/** What is left changed after the person read it, so the new list is shown and nothing was deleted. */
export const DeleteBlockersChanged: Story = {
  args: {
    deleteDialog: (
      <DeleteDialogView
        {...blocked}
        failure={wording.fault.refused["removal_changed"] ?? null}
      />
    ),
  },
};

export const StartRemovalFailed: Story = {
  args: {
    deleteDialog: <DeleteDialogView {...blocked} failure={words.startFailed} />,
  },
};

/** Refused because an agent works; the person can press again once it is done. */
export const DeleteWhileWorking: Story = {
  args: {
    deleteDialog: (
      <DeleteDialogView
        {...blocked}
        failure={wording.fault.refused["work_running"] ?? null}
      />
    ),
  },
  play: async () => {
    await expect(
      await screen.findByRole("button", { name: words.confirmAnyway }),
    ).toBeEnabled();
    await expect(
      screen.getByRole("button", { name: words.start }),
    ).toBeEnabled();
  },
};

export const DeleteFolderMissing: Story = {
  args: {
    deleteDialog: (
      <DeleteDialogView
        {...deleting}
        consequences={[words.folderGoes, words.folderMissing(FOLDER)]}
      />
    ),
  },
};

/** Builder keeps this project's files itself, so nothing of it stays. */
export const DeleteWithoutFolder: Story = {
  args: {
    deleteDialog: (
      <DeleteDialogView {...deleting} consequences={[words.allGoes]} />
    ),
  },
};

export const DeleteReading: Story = {
  args: {
    deleteDialog: (
      <DeleteDialogView
        {...deleting}
        loading
        canDelete={false}
        consequences={[]}
      />
    ),
  },
};

export const Deleting: Story = {
  args: { deleteDialog: <DeleteDialogView {...deleting} deleting /> },
};

export const DeleteFailed: Story = {
  args: {
    deleteDialog: (
      <DeleteDialogView
        {...deleting}
        failure={wording.fault.refused["documents_not_written"] ?? null}
      />
    ),
  },
};
