import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn } from "storybook/test";
import { wording } from "../../config.ts";
import type { ProjectMenuViewProps } from "../project-menu.types.ts";
import { ProjectMenuView } from "../project-menu.view.tsx";
import type { LibraryProject } from "./project-cards.tsx";
import type { ProjectCover } from "./project-cover.types.ts";
import type { ProjectLibraryViewProps } from "./project-library.types.ts";
import { ProjectLibraryView } from "./project-library.view.tsx";

function Host(args: ProjectLibraryViewProps) {
  const [filter, setFilter] = useState(args.filter);
  const [layout, setLayout] = useState(args.layout);
  return (
    <ProjectLibraryView
      {...args}
      projects={
        // The page reads no covers for its list.
        layout === "rows"
          ? args.projects.map((project) => ({
              ...project,
              cover: { kind: "nothing" as const },
            }))
          : args.projects
      }
      filter={filter}
      onFilterChange={setFilter}
      layout={layout}
      onLayoutChange={setLayout}
    />
  );
}

function page(title: string, lines: readonly string[]): ProjectCover {
  const html = `<!doctype html>
<html>
  <body style="margin:0;font-family:system-ui;background:#fbf7f1;color:#2b2118">
    <header style="padding:32px 48px;border-bottom:1px solid #e5dccf">
      <strong style="font-size:28px">${title}</strong>
    </header>
    <main style="padding:48px">
      ${lines.map((line) => `<p style="font-size:32px;margin:0 0 24px">${line}</p>`).join("")}
    </main>
  </body>
</html>`;
  const url = `data:text/html,${encodeURIComponent(html)}`;
  return { kind: "mockup", files: { url, download: url } };
}

const bakery: LibraryProject = {
  id: "bakery-orders",
  title: "Bakery orders",
  stage: "building",
  lastActivityAt: "2026-12-14T08:12:00.000Z",
  lastActive: "2 hours ago",
  cover: page("Northside Bakery", [
    "Saturday orders",
    "14 to bake, 3 to collect before noon.",
  ]),
};
const rota: LibraryProject = {
  id: "volunteer-rota",
  title: "Volunteer rota for the community garden",
  stage: "shipped",
  lastActivityAt: "2026-12-12T17:40:00.000Z",
  lastActive: "2 days ago",
  cover: page("Garden rota", ["This week", "Watering: Sam, Priya, Jo"]),
};
const tracker: LibraryProject = {
  id: "reading-tracker",
  title: "Reading tracker",
  stage: "idea",
  lastActivityAt: "2026-12-09T10:00:00.000Z",
  lastActive: "5 days ago",
  cover: { kind: "document", title: "Problem brief" },
};
const invoices: LibraryProject = {
  id: "invoice-reminders",
  title: "Invoice reminders",
  stage: "building",
  lastActivityAt: "2026-12-02T13:25:00.000Z",
  lastActive: "12 days ago",
  cover: { kind: "nothing" },
};
const archived: LibraryProject = {
  id: "old-landing-page",
  title: "Old landing page",
  stage: "archived",
  lastActivityAt: "2026-07-18T15:00:00.000Z",
  lastActive: "5 months ago",
  cover: { kind: "nothing" },
};

const menu: Omit<ProjectMenuViewProps, "trigger"> = {
  align: "end",
  side: "bottom",
  sideOffset: 4,
  archived: false,
  shipped: false,
  onRename: fn(),
  onExport: fn(),
  onToggleShipped: fn(),
  onToggleArchived: fn(),
  asksBeforeDelete: true,
  onCancelRemoval: null,
  onDelete: fn(),
  renameDialog: null,
  exportDialog: null,
  deleteDialog: null,
};

const meta = {
  title: "Screens/Projects/Library",
  component: ProjectLibraryView,
  parameters: { layout: "fullscreen" },
  args: {
    status: "ready",
    filter: null,
    onFilterChange: fn(),
    counts: { idea: 1, building: 2, shipped: 1, archived: 1 },
    projects: [bakery, rota, tracker, invoices],
    layout: "grid",
    onLayoutChange: fn(),
    onOpen: fn(),
    onNewProject: fn(),
    onCoverNear: fn(),
    menu: (_projectId, trigger) => (
      <ProjectMenuView {...menu} trigger={trigger} />
    ),
    focusAfterChange: null,
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof ProjectLibraryView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Tiles: Story = {};

export const Rows: Story = { args: { layout: "rows" } };

const beingRemoved: LibraryProject[] = [
  { ...bakery, removal: "removing" },
  { ...rota, removal: "blocked" },
  { ...tracker, removal: "ready" },
  invoices,
];

/** A project being removed says where that stands in place of its stage. */
export const BeingRemoved: Story = {
  args: { projects: beingRemoved },
  play: async ({ canvas }) => {
    const { badge } = wording.removal;
    for (const text of [badge.removing, badge.blocked, badge.ready])
      await expect(canvas.getByText(text)).toBeVisible();
  },
};

export const BeingRemovedRows: Story = {
  args: { projects: beingRemoved, layout: "rows" },
};

export const LongTitles: Story = {
  args: {
    layout: "rows",
    projects: [
      {
        ...invoices,
        title:
          "Build an internal tool for approving purchase requests. Staff submit a request with an amount and a reason, their manager approves or rejects it, and anything over $5,000 also needs finance approval.",
      },
      { ...tracker, title: "ReadingTracker".repeat(30) },
    ],
  },
};

/** Stages with nothing in them are dimmed in the filters, and can still be pressed. */
export const EmptyStages: Story = {
  args: {
    counts: { idea: 1, building: 2, shipped: 0, archived: 0 },
    projects: [bakery, tracker, invoices],
  },
};

export const FilteredToBuilding: Story = {
  args: { filter: "building", projects: [bakery, invoices] },
};

/** Archived projects show only under their own filter, where they can be restored. */
export const Archived: Story = {
  args: { filter: "archived", projects: [archived] },
};

export const Reading: Story = { args: { status: "loading", projects: [] } };

export const Unreadable: Story = { args: { status: "failed", projects: [] } };

export const NoProjects: Story = {
  args: {
    projects: [],
    counts: { idea: 0, building: 0, shipped: 0, archived: 0 },
  },
};

export const EveryProjectArchived: Story = {
  args: {
    projects: [],
    counts: { idea: 0, building: 0, shipped: 0, archived: 1 },
  },
};

export const NoIdeas: Story = {
  args: {
    filter: "idea",
    projects: [],
    counts: { idea: 0, building: 2, shipped: 1, archived: 1 },
  },
};

export const NothingBeingBuilt: Story = {
  args: {
    filter: "building",
    projects: [],
    counts: { idea: 1, building: 0, shipped: 1, archived: 1 },
  },
};
