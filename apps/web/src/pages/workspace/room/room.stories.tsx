import type { Meta, StoryObj } from "@storybook/react-vite";
import { createRef, useState } from "react";
import { Button } from "@corbits/react-ui";
import { Download, Monitor, Smartphone } from "lucide-react";
import {
  PageAside,
  PageBack,
  PageBounded,
  PageFoot,
  PageTop,
} from "@corbits-builder/plugin-ui/page";
import { expect, fn, screen, userEvent, waitFor, within } from "storybook/test";
import type { AppFolderIsolation } from "@corbits-builder/schemas/project";
import type { SettledFolder } from "../../../components/composer/project-folder.ts";
import { ShellHeaderView } from "../../../components/shell-header/shell-header.view.tsx";
import { wording } from "../../../config.ts";
import { useUnsent } from "../../../lib/unsent.ts";
import { useSidebar } from "../../../lib/sidebar-setting.ts";
import thread, { Thinking } from "../chat/transcript.stories.tsx";
import type { PaneDocument } from "../pane/pane-documents.ts";
import { composer, question, working } from "../prompt/prompt-box.fixtures.ts";
import type { RemovalBar } from "../prompt/prompt-box.types.ts";
import planTimeline from "../sidebar/plan-timeline.stories.tsx";
import type { SidebarSection } from "../sidebar/sidebar-sections.tsx";
import { ScreenCard } from "@corbits-builder/plugin-ui/screen-card";
import { RoomView, type RoomViewProps } from "./room.view.tsx";

const brief: PaneDocument = {
  id: "problem_brief",
  title: "Problem brief",
  status: "Version 2",
  approved: false,
  unread: true,
};

function Room(args: RoomViewProps) {
  const { dock, sidebar } = args;
  // A key of its own, so words typed in one story stay out of the next.
  const [draftKey] = useState(() => `unsent:story:${crypto.randomUUID()}`);
  const [, setText] = useUnsent(draftKey);
  const [projectOpen, setProjectOpen] = useState(args.layout.projectOpen);
  return (
    <div style={{ height: "100vh", display: "flex", flexDirection: "column" }}>
      <RoomView
        {...args}
        layout={{
          ...args.layout,
          projectOpen,
          onCloseProject: () => setProjectOpen(false),
        }}
        dock={
          dock.kind === "composer"
            ? {
                ...dock,
                draftKey,
                onTextChange: setText,
              }
            : dock
        }
        sidebar={{
          ...sidebar,
          files:
            sidebar.files === undefined
              ? undefined
              : {
                  ...sidebar.files,
                  onOpen: () => setProjectOpen(true),
                },
        }}
      />
    </div>
  );
}

const layout: RoomViewProps["layout"] = {
  projectReady: false,
  projectOpen: false,
  documentGround: "white",
  waitedOnShown: false,
  onCloseProject: fn(),
};

const sidebar: RoomViewProps["sidebar"] = {
  open: true,
  drawer: false,
  onDismiss: fn(),
  plan: planTimeline.args,
};

const documentPane: RoomViewProps["documentPane"] = {
  projectTitle: "Bakery orders",
  documents: [],
  selectedId: null,
  state: undefined,
  onSelect: fn(),
  onSeen: fn(),
};

const withBrief = {
  layout: { ...layout, projectReady: true },
  documentPane: {
    ...documentPane,
    documents: [brief],
    selectedId: brief.id,
    state: { status: "loading" },
  },
  sidebar: {
    ...sidebar,
    files: {
      files: [{ id: brief.id, name: "Brief", opens: brief.id, files: [] }],
      shown: null,
      onOpen: fn(),
    },
  },
} satisfies Partial<RoomViewProps>;

const meta = {
  title: "Screens/Workspace/Room",
  component: RoomView,
  parameters: { layout: "fullscreen" },
  args: {
    title: "Bakery orders",
    layout,
    conversation: { thread: thread.args, empty: null },
    dock: composer,
    sidebar,
    waiting: null,
    space: null,
    documentPane,
    topRight: [],
    paneRef: createRef(),
    paneParts: { writtenDocument: () => null, pluginPane: () => null },
    pluginSpace: null,
  },
  render: (args) => <Room {...args} />,
} satisfies Meta<typeof RoomView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NewProject: Story = {
  args: {
    conversation: { thread: { turns: [] }, empty: "new" },
    sidebar: { ...sidebar, plan: { ...planTimeline.args, plan: [] } },
  },
};

const folderRow = (isolation: AppFolderIsolation): SettledFolder => ({
  path: "/Users/ada/src/shop",
  sandbox: {
    isolation,
    onChange: fn(),
    sandboxedHint: wording.projectFolder.sandbox.stopsCoder,
  },
});

/** A folder project names its folder under the prompt box, its path on hover, and its sandbox mode. */
export const FolderProject: Story = {
  args: { dock: { ...composer, folder: folderRow("sandbox") } },
};

export const FolderProjectUnrestricted: Story = {
  args: { dock: { ...composer, folder: folderRow("none") } },
};

/** The menu says what switching back does to a coder that is running. */
export const FolderProjectSandboxMenuOpen: Story = {
  ...FolderProjectUnrestricted,
  play: async ({ canvasElement }) => {
    const { labels, menu, stopsCoder } = wording.projectFolder.sandbox;
    await userEvent.click(
      within(canvasElement).getByRole("button", { name: menu(labels.none) }),
    );
    await expect(await screen.findByText(stopsCoder)).toBeVisible();
  },
};

export const Conversation: Story = {};

/** With the sidebar hidden from the header, the page's surface takes the whole width. */
export const SidebarHidden: Story = {
  args: { sidebar: { ...sidebar, open: false } },
};

/** The room's sidebar as the room keeps it, from the setting the header's toggle shares. */
function RoomWithSetting(args: RoomViewProps) {
  const setting = useSidebar();
  return (
    <Room
      {...args}
      sidebar={{
        ...args.sidebar,
        open: setting.open,
        drawer: setting.drawer,
        onDismiss: setting.leave,
      }}
    />
  );
}

/** The header's toggle, on the same setting, as the shell draws it over the room. */
function HeaderToggle() {
  const setting = useSidebar();
  return (
    <ShellHeaderView
      current={null}
      tabs={[]}
      selectedTab={null}
      startingTab={null}
      sidebarToggle={{ open: setting.open, onToggle: setting.toggle }}
      onHome={fn()}
      onSettings={fn()}
      onSelectTab={fn()}
      onCloseTab={fn()}
    />
  );
}

/**
 * On a narrow window the sidebar is a drawer lifted over the page's surface, put away until the
 * header's toggle opens the one the room draws.
 */
export const SidebarDrawer: Story = {
  globals: { viewport: { value: "mobile1" } },
  render: (args) => (
    <>
      <HeaderToggle />
      <RoomWithSetting {...args} />
    </>
  ),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const plan = wording.projectShell.plan;
    // The drawer's state outlives a story's rerun, so the play starts from one put away.
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(canvas.getByText(plan)).not.toBeVisible());
    await userEvent.click(
      canvas.getByRole("button", { name: wording.shell.showSidebar }),
    );
    // It fades in.
    await waitFor(() => expect(canvas.getByText(plan)).toBeVisible());
  },
};

export const CoordinatorThinking: Story = {
  args: {
    conversation: {
      thread: { ...thread.args, ...Thinking.args },
      empty: null,
    },
    dock: {
      ...composer,
      status: { state: "working", label: wording.promptBox.status.thinking },
    },
  },
};

export const DirectorWorking: Story = { args: { dock: working } };

export const NewVersionReady: Story = {
  args: {
    ...withBrief,
    dock: {
      ...composer,
      status: {
        state: "ready",
        label: wording.promptBox.status.ready("Problem brief", 2),
        action: wording.promptBox.status.open,
        onAction: fn(),
      },
    },
  },
};

export const WorkFailed: Story = {
  args: {
    dock: {
      ...composer,
      status: {
        state: "failed",
        label: wording.promptBox.status.stopped("Writing the Problem brief"),
        action: wording.promptBox.status.tryAgain,
        onAction: fn(),
      },
    },
  },
};

export const QuestionOpen: Story = {
  args: {
    dock: { ...composer, placeholder: wording.questions.composerPlaceholder },
    waiting: {
      kind: "question",
      question,
      disabled: false,
      onAnswer: fn(() => Promise.resolve(true)),
    },
  },
};

export const ScreenWaiting: Story = {
  args: {
    ...withBrief,
    waiting: { kind: "screen", title: "Approve the documents", decides: true },
  },
};

export const ProjectOpenLoading: Story = {
  args: {
    ...withBrief,
    layout: { ...withBrief.layout, projectOpen: true },
  },
};

export const ProjectOpenFailed: Story = {
  args: {
    ...withBrief,
    layout: { ...withBrief.layout, projectOpen: true },
    documentPane: {
      ...withBrief.documentPane,
      state: {
        status: "error",
        message: "The Problem brief could not be read.",
        retryable: true,
      },
      onRetry: fn(),
    },
  },
};

// A plugin surface's status as the room shows it: its row in the sidebar's Live group, for every
// plugin surface, whatever its slot.
const previewRow = {
  id: "app",
  label: "Preview",
  icon: { sidebar: "monitor-play" },
  status: "success",
  group: "live",
  selected: false,
} as const;

const withLiveRows = (...rows: readonly SidebarSection[]) => ({
  ...withBrief,
  sidebar: {
    ...withBrief.sidebar,
    sections: { sections: [previewRow, ...rows], onOpen: fn() },
  },
});

/** A stage surface, such as the Publish tab: its status shows in the sidebar only. */
export const PluginStatusInSidebar: Story = {
  args: withLiveRows({
    id: "plugin-publish-published",
    label: "Publish changes",
    ariaLabel: "Publish: Publish changes",
    icon: { status: "upload" },
    status: "warning",
    group: "live",
    selected: false,
  }),
};

/** A corner surface: its status shows in the sidebar and, as a button, at the room's top right. */
export const CornerSurfaceStatus: Story = {
  args: {
    ...withLiveRows({
      id: "plugin-sync-status",
      label: "Synced",
      ariaLabel: "Sync: Synced",
      icon: { status: "sync" },
      status: "neutral",
      group: "live",
      selected: false,
    }),
    topRight: [
      {
        tab: "Sync",
        label: "Synced",
        icon: "sync",
        tone: "neutral",
        onOpen: fn(),
      },
    ],
  },
};

export const Archived: Story = {
  args: {
    conversation: { thread: thread.args, empty: "archived" },
    dock: { kind: "archived", restoring: false, fault: null, onRestore: fn() },
  },
};

const TAKEN_DOWN = {
  key: "first",
  title: "Take down from Cloudflare",
  statement:
    "Take down what is published at https://bakery-orders.acme.workers.dev. Your app stops answering at its address.",
  state: "done" as const,
};
const LEFT = {
  key: "second",
  title: "Delete DigitalOcean server",
  statement:
    "Delete the server at DigitalOcean, which costs $6 a month. What people entered in the app is deleted with it.",
  state: "running" as const,
};
const removing: RemovalBar = {
  status: "removing",
  approved: [TAKEN_DOWN, LEFT],
  left: 1,
  actions: { onDelete: fn(), onCancel: fn(), busy: false },
};
const blocked: RemovalBar = {
  ...removing,
  status: "blocked",
  approved: [TAKEN_DOWN, { ...LEFT, state: "failed" }],
};
const ready: RemovalBar = {
  ...removing,
  status: "ready",
  approved: [TAKEN_DOWN, { ...LEFT, state: "done" }],
  left: 0,
};
const removalWords = wording.removal;

export const Removing: Story = {
  args: { dock: { ...working, removal: removing } },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(removalWords.progress(1, 2))).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", { name: removalWords.cancel }),
    );
    await expect(removing.actions?.onCancel).toHaveBeenCalled();
  },
};

export const RemovingWaitsForSignIn: Story = {
  args: {
    dock: {
      ...composer,
      removal: {
        ...removing,
        approved: [TAKEN_DOWN, { ...LEFT, state: "needs_you" }],
      },
    },
    waiting: { kind: "screen", title: "Sign in", decides: false },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(removalWords.signIn)).toBeVisible();
  },
};

export const RemovalNotFinished: Story = {
  args: {
    dock: {
      ...composer,
      removal: blocked,
      status: {
        state: "ready",
        label: wording.promptBox.status.ready("Problem brief", 2),
        action: wording.promptBox.status.open,
        onAction: fn(),
      },
    },
  },
  play: async ({ canvas, canvasElement }) => {
    await expect(canvas.getByText(removalWords.blocked(1))).toBeVisible();
    // The status pill floats above the box, and must not cover the removal's buttons.
    const pill = canvasElement.querySelector('[data-slot="pill"]');
    const showLeft = canvas.getByRole("button", {
      name: removalWords.showLeft,
    });
    await expect(showLeft.getBoundingClientRect().bottom).toBeLessThanOrEqual(
      pill?.getBoundingClientRect().top ?? 0,
    );
    await userEvent.click(
      canvas.getByRole("button", { name: removalWords.showLeft }),
    );
    await expect(blocked.actions?.onDelete).toHaveBeenCalled();
  },
};

/** Nothing is left to do, so the way to delete takes the prompt box's place. */
export const ReadyToDelete: Story = {
  args: { dock: { kind: "removal_ready", removal: ready } },
  play: async ({ canvas }) => {
    await expect(canvas.queryByRole("textbox")).not.toBeInTheDocument();
    await userEvent.click(
      canvas.getByRole("button", { name: wording.deleteProject.confirm }),
    );
    await expect(ready.actions?.onDelete).toHaveBeenCalled();
  },
};

/** A person who cannot change the project sees only where its removal stands. */
export const RemovingForMember: Story = {
  args: {
    dock: {
      ...composer,
      removal: { ...removing, approved: [], left: 0, actions: null },
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(removalWords.badge.removing)).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: removalWords.cancel }),
    ).not.toBeInTheDocument();
  },
};

export const ReadyToDeleteForMember: Story = {
  args: {
    dock: {
      kind: "removal_ready",
      removal: { ...ready, approved: [], actions: null },
    },
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByText(removalWords.badge.ready)).toBeVisible();
    await expect(
      canvas.queryByRole("button", { name: wording.deleteProject.confirm }),
    ).not.toBeInTheDocument();
  },
};

export const Dark: Story = { globals: { mode: "dark" } };

/**
 * A plugin's surface as its page lays it out: Back and a step's eyebrow in the top row level with
 * the close button, a pill of actions at the side, which joins the foot on a narrow page, and a bar
 * floating above the prompt box.
 */
function SamplePage({ bounded }: { bounded: boolean }) {
  const card = {
    height: "12rem",
    border: "1px solid var(--wb-border)",
    borderRadius: "var(--radius-panel)",
  };
  return (
    <>
      <PageTop
        start={<PageBack label="Back" onClick={fn()} />}
        middle={bounded ? "Checkout — Empty cart" : "Step 2 of 3"}
      />
      {bounded ? (
        <PageBounded>
          <div style={{ flex: 1, overflow: "auto", background: "#fff" }}>
            <div style={{ height: "80rem", margin: "var(--space-4)" }}>
              A page that scrolls itself.
            </div>
          </div>
        </PageBounded>
      ) : (
        <div
          style={{
            display: "grid",
            gap: "var(--space-4)",
            maxWidth: "48rem",
            margin: "0 auto",
            padding: "0 var(--space-6)",
          }}
        >
          <h2 style={{ margin: 0, textAlign: "center" }}>
            How should people move around your app?
          </h2>
          {Array.from({ length: 6 }, (_, index) => (
            <div key={index} style={card} />
          ))}
          <p style={{ margin: 0 }}>The last row, clear of the box.</p>
        </div>
      )}
      <PageAside>
        <div
          style={{
            display: "flex",
            flexDirection: "inherit",
            padding: "4px",
            border: "1px solid var(--wb-border)",
            borderRadius: "999px",
            background: "var(--wb-background)",
          }}
        >
          <Button size="icon" variant="ghost" aria-label="Desktop">
            <Monitor size={16} aria-hidden="true" />
          </Button>
          <Button size="icon" variant="ghost" aria-label="Phone">
            <Smartphone size={16} aria-hidden="true" />
          </Button>
          <Button size="icon" variant="ghost" aria-label="Download">
            <Download size={16} aria-hidden="true" />
          </Button>
        </div>
      </PageAside>
      {bounded ? null : (
        <PageFoot>
          <Button size="sm" variant="outline">
            Compare both
          </Button>
        </PageFoot>
      )}
    </>
  );
}

const samplePage = {
  space: { key: "sample", title: "Decide layout", place: "page", shows: null },
} satisfies Partial<RoomViewProps>;

/** A flow page: it scrolls behind the prompt box, its last row clear of the box and the foot. */
export const PluginPageFlow: Story = {
  args: { ...samplePage, pluginSpace: <SamplePage bounded={false} /> },
};

/** A bounded page: it stands between the top row and the prompt box, and scrolls itself. */
export const PluginPageBounded: Story = {
  args: { ...samplePage, pluginSpace: <SamplePage bounded /> },
};

/** On a narrow page the side's actions join the foot. */
export const PluginPageNarrow: Story = {
  globals: { viewport: { value: "mobile1" } },
  args: {
    ...samplePage,
    sidebar: { ...sidebar, open: false },
    pluginSpace: <SamplePage bounded={false} />,
  },
};

/** A screen placed in a dialog: the app's shared dialog over the room, the screen's own title in it. */
export const PluginModal: Story = {
  args: {
    space: {
      key: "connect",
      title: "Connect your server",
      place: "modal",
      shows: null,
    },
    pluginSpace: (
      <ScreenCard title="Connect your server">
        <p style={{ margin: 0 }}>
          Rent a server with Ubuntu or Debian from any hosting provider, and
          give them the key below.
        </p>
      </ScreenCard>
    ),
  },
};
