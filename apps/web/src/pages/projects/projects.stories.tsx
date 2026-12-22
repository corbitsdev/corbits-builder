import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";
import {
  useAttachments,
  type AttachmentItem,
  type PromptInputModelOption,
} from "@corbits/react-ui";
import type { LibraryProject } from "./project-cards.tsx";
import type { ProjectsViewProps } from "./projects.types.ts";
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
    onOpenLibrary: fn() as ProjectsViewProps["onOpenLibrary"],
    onOpenProject: fn(),
    menu: (_projectId, trigger) => trigger,
    renderStarting: ({ title, status }) => (
      <div style={{ padding: "2rem" }}>
        <strong>{title || "New project"}</strong> — {status}
      </div>
    ),
    onImportFile: fn(),
    onPickFolder: fn(),
    onImportFolderFiles: fn(),
    approvals: null,
    folder: null,
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof ProjectsView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const WithRecentProjects: Story = {};

export const EmptyNoRecentProjects: Story = {
  args: {
    recent: [],
    onOpenLibrary: undefined,
  },
};

export const WithDraftIdea: Story = {
  args: {
    idea: "Build a neighborhood tool library where members reserve drills, ladders, and saws for the weekend.",
    recent: recentProjects.slice(0, 2),
    onOpenLibrary: undefined,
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
    onOpenLibrary: undefined,
  },
};

export const ImportingFolderReview: Story = {
  args: {
    recent: [],
    onOpenLibrary: undefined,
    folder: {
      reading: {
        title: "Bakery storefront",
        folderName: "bakery-storefront",
        code: { files: 24, size: "148 KB" },
        found: ["Brief", "Design notes"],
        toWrite: ["Plan"],
        empty: false,
        warnings: ["Skipped node_modules/ automatically."],
        leaveOut: [
          {
            path: ".env.local",
            reason: "looks like local secrets",
            leftOut: true,
          },
        ],
      },
      onLeaveOut: fn(),
      onImport: fn(),
      onCancel: fn(),
    },
  },
};
