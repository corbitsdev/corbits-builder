import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { expect, fn, screen, userEvent, within } from "storybook/test";
import {
  useAttachments,
  type AttachmentItem,
  type PromptInputModelOption,
} from "@corbits/react-ui";
import { wording } from "../../config.ts";
import type { ProjectFolderRow } from "../../components/composer/project-folder.ts";
import type { LibraryProject } from "./project-cards.tsx";
import type {
  ExistingProject,
  ProjectsViewProps,
  RefusedFolder,
} from "./projects.types.ts";
import { ProjectsView } from "./projects.view.tsx";

const profiles: readonly PromptInputModelOption[] = [
  {
    id: "anthropic-balanced",
    name: "Claude Sonnet",
    detail: "Balanced speed and quality",
    group: "Anthropic",
  },
  {
    id: "openai-balanced",
    name: "GPT-5",
    detail: "Strong reasoning and code",
    group: "OpenAI",
  },
  {
    id: "google-fast",
    name: "Gemini Flash",
    detail: "Fast drafts and iterations",
    group: "Google",
  },
];

const habitPage = `data:text/html,${encodeURIComponent(`<!doctype html>
<html>
  <body style="margin:0;padding:48px;font-family:system-ui;background:#f4f7f2;color:#1f2a1c">
    <h1 style="font-size:56px;margin:0 0 24px">Today</h1>
    <p style="font-size:32px;margin:0">Read, stretch, water the plants.</p>
  </body>
</html>`)}`;

const recentProjects: readonly LibraryProject[] = [
  {
    id: "proj-habit-tracker",
    title: "Habit tracker",
    stage: "building",
    lastActivityAt: "2026-12-14T05:30:00Z",
    lastActive: "2 hours ago",
    cover: { kind: "mockup", files: { url: habitPage, download: habitPage } },
  },
  {
    id: "proj-bakery-menu",
    title: "Sourdough bakery menu",
    stage: "shipped",
    lastActivityAt: "2026-12-13T18:15:00Z",
    lastActive: "Yesterday",
    cover: { kind: "document", title: "Problem brief" },
  },
  {
    id: "proj-invoice-desk",
    title: "Invoice desk",
    stage: "idea",
    lastActivityAt: "2026-12-11T10:00:00Z",
    lastActive: "3 days ago",
    cover: { kind: "nothing" },
  },
];

function Host(args: ProjectsViewProps) {
  const [idea, setIdea] = useState(args.idea);
  const [files, setFiles] = useState<readonly AttachmentItem[]>(
    args.attachments.files,
  );
  const intake = useAttachments({ attachments: files });
  const [followUp, setFollowUp] = useState(args.followUp);
  const [profile, setProfile] = useState(args.profile);

  return (
    <ProjectsView
      {...args}
      idea={idea}
      onIdeaChange={setIdea}
      attachments={{
        files,
        onAdd: (picked) => {
          const { accepted } = intake.add(picked);
          if (accepted.length > 0)
            setFiles((current) => [...current, ...accepted]);
        },
        onRemove: (id) =>
          setFiles((current) => current.filter((item) => item.id !== id)),
      }}
      followUp={followUp}
      onFollowUpChange={setFollowUp}
      profile={profile}
      onProfileChange={setProfile}
    />
  );
}

const meta = {
  title: "Screens/Projects/Home",
  component: ProjectsView,
  parameters: {
    layout: "fullscreen",
  },
  args: {
    activity: "idle",
    sidebar: {
      open: true,
      drawer: false,
      onDismiss: fn(),
    },
    idea: "",
    onIdeaChange: fn(),
    attachments: {
      files: [],
      onAdd: fn(),
      onRemove: fn(),
    },
    followUp: "",
    onFollowUpChange: fn(),
    onStart: fn(),
    profiles,
    profile: "anthropic-balanced",
    onProfileChange: fn(),
    recent: recentProjects,
    onCoverNear: fn(),
    onOpenLibrary: fn(),
    onOpenProject: fn(),
    menu: (_projectId, trigger) => trigger,
    renderStarting: ({ title, status }) => (
      <div style={{ padding: "2rem" }}>
        <strong>{title || "New project"}</strong> — {status}
      </div>
    ),
    onImportFile: fn(),
    folderImport: { onPick: fn(), onFiles: fn() },
    importReview: null,
    canStart: true,
    projectFolder: null as ProjectFolderRow | null,
    existingProject: null as ExistingProject | null,
    refusedFolder: null as RefusedFolder | null,
    onDropFolder: null,
    onDropExport: null,
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof ProjectsView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithRecentProjects: Story = {};

export const EmptyNoRecentProjects: Story = {
  args: {
    recent: [],
  },
};

export const WithDraftIdea: Story = {
  args: {
    idea: "Build a neighborhood tool library where members reserve drills, ladders, and saws for the weekend.",
    recent: recentProjects.slice(0, 2),
  },
};

export const WithStagedAttachments: Story = {
  args: {
    idea: "Redesign the onboarding flow using these brand notes and CSV export.",
    attachments: {
      files: [
        {
          id: "att-1",
          name: "brand-guidelines.pdf",
          size: 245_760,
          mediaType: "application/pdf",
        },
        {
          id: "att-2",
          name: "members-sample.csv",
          size: 18_432,
          mediaType: "text/csv",
        },
      ],
      onAdd: fn(),
      onRemove: fn(),
    },
    recent: recentProjects.slice(0, 2),
  },
};

const IDEA = "Add a page where wholesale customers place standing orders.";
const text = wording.projectFolder;

const newFolder: ProjectFolderRow = {
  label: text.newFolderIn("~/Builder"),
  path: null,
  sandbox: { isolation: "sandbox", onChange: fn(), sandboxedHint: null },
  disabled: false,
  choice: {
    newFolder: text.newFolderIn("~/Builder"),
    onNewFolder: fn(),
    onPick: fn(),
  },
  asProject: null,
  notes: [],
  refusal: null,
};

const repository: ProjectFolderRow = {
  ...newFolder,
  label: "shop",
  path: "/Users/ada/src/shop",
};

/** The home page in the desktop app, with its folder row. */
const inFolder = (projectFolder: ProjectFolderRow) => ({
  idea: IDEA,
  folderImport: null,
  canStart: projectFolder.refusal === null,
  projectFolder,
});

export const FolderNothingPicked: Story = { args: inFolder(newFolder) };

export const FolderPickedRepository: Story = { args: inFolder(repository) };

export const FolderPickedWithoutGit: Story = {
  args: inFolder({ ...repository, notes: [text.noGit] }),
};

export const FolderPickedWithProjectFile: Story = {
  args: inFolder({
    ...repository,
    asProject: { checked: true, onChange: fn() },
  }),
};

/** Starting afresh in it replaces the documents it holds, which the row then says. */
export const FolderPickedProjectFileLeftOut: Story = {
  args: inFolder({
    ...repository,
    asProject: { checked: false, onChange: fn() },
    notes: [text.asProjectHint],
  }),
};

/** The home page keeps the folder it had while it offers the project that holds the picked one. */
const heldBy = (existing: Partial<ExistingProject>) => ({
  ...inFolder(newFolder),
  existingProject: {
    projectId: "bakery-orders",
    title: "Bakery orders",
    archived: true,
    relation: "same" as const,
    restoring: false,
    fault: null,
    onConfirm: fn(),
    onCancel: fn(),
    ...existing,
  },
});

export const FolderOfArchivedProject: Story = { args: heldBy({}) };

export const FolderOfActiveProject: Story = {
  args: heldBy({ archived: false }),
};

export const FolderAroundAnotherProjects: Story = {
  args: heldBy({ relation: "inside" }),
};

export const FolderInsideAnotherProjects: Story = {
  args: heldBy({ archived: false, relation: "contains" }),
};

export const FolderProjectRestoring: Story = {
  args: heldBy({ restoring: true }),
};

export const FolderProjectNotRestored: Story = {
  args: heldBy({
    fault: text.existing.restoreFailed(
      "Bakery orders",
      wording.fault.status.unreachable,
    ),
  }),
};

/** Picking the home folder leaves the page on the folder it had. */
export const HomeFolderPicked: Story = {
  args: {
    ...inFolder(newFolder),
    refusedFolder: {
      reason: text.folderRefusal("home_or_ancestor"),
      onClose: fn(),
    },
  },
};

export const FolderPickedRefused: Story = {
  args: inFolder({
    ...repository,
    refusal: text.folderRefusal("not_writable"),
  }),
};

export const ProjectsFolderRefused: Story = {
  args: inFolder({
    ...newFolder,
    label: text.newFolderIn("/Volumes/Work/Builder"),
    refusal: text.folderRefusal("outside_home"),
  }),
};

/** The server takes no folders, so there is no row. */
export const FoldersNotTaken: Story = { args: { idea: IDEA } };

/** Only the import found that the folder's project file is gone. */
export const FolderRefusedByImport: Story = {
  args: inFolder({
    ...repository,
    asProject: { checked: true, onChange: fn() },
    refusal: text.folderRefusal("project_file_missing"),
  }),
};

export const FolderUnrestricted: Story = {
  args: inFolder({
    ...newFolder,
    sandbox: { isolation: "none", onChange: fn(), sandboxedHint: null },
  }),
};

export const FolderSandboxMenuOpen: Story = {
  args: inFolder(newFolder),
  play: async ({ canvasElement }) => {
    const { labels, menu, unrestrictedWarning } = text.sandbox;
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: menu(labels.sandbox),
      }),
    );
    await expect(await screen.findByText(unrestrictedWarning)).toBeVisible();
  },
};

/** The picked folder's menu keeps the new folder, which is the way back to it. */
export const FolderMenuOpen: Story = {
  args: inFolder(repository),
  play: async ({ canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: text.folderMenu(repository.label),
      }),
    );
    await expect(await screen.findByText(text.chooseFolder)).toBeVisible();
  },
};

/** A browser has no folder dialog that gives a path, so new projects get new folders. */
export const FolderInBrowser: Story = {
  args: {
    ...inFolder({ ...newFolder, choice: null }),
    folderImport: { onPick: fn(), onFiles: fn() },
  },
};

/** Drops a file on the page's heading, well outside the prompt box. */
function dropBesideTheBox(name: string) {
  const dataTransfer = new DataTransfer();
  dataTransfer.items.add(new File(["{}"], name));
  screen
    .getByRole("heading", { name: wording.newProject.title })
    .dispatchEvent(
      new DragEvent("drop", { bubbles: true, cancelable: true, dataTransfer }),
    );
}

/** A file dropped anywhere on the page is attached. */
export const FileDroppedBesideTheBox: Story = {
  args: { onDropExport: fn() },
  play: async ({ args }) => {
    dropBesideTheBox("brand-guidelines.pdf");
    await expect(
      await screen.findByText("brand-guidelines.pdf"),
    ).toBeInTheDocument();
    await expect(args.onDropExport).not.toHaveBeenCalled();
  },
};

/** An export dropped anywhere on the page is opened, not attached. */
export const ExportDroppedBesideTheBox: Story = {
  args: { onDropExport: fn() },
  play: async ({ args }) => {
    dropBesideTheBox("bakery-orders.zip");
    await expect(args.onDropExport).toHaveBeenCalledOnce();
    await expect(screen.queryByText("bakery-orders.zip")).toBeNull();
  },
};
