import type { Meta, StoryObj } from "@storybook/react-vite";
import { createRef, useState } from "react";
import { fn } from "storybook/test";
import { wording } from "../../../config.ts";
import thread, { Thinking } from "../chat/transcript.stories.tsx";
import type { PaneDocument } from "../pane/pane-documents.ts";
import { composer, question, working } from "../prompt/prompt-box.fixtures.ts";
import planTimeline from "../sidebar/plan-timeline.stories.tsx";
import type { SidebarSection } from "../sidebar/sidebar-sections.tsx";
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
  const [text, setText] = useState(dock.kind === "composer" ? dock.text : "");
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
            ? { ...dock, text, onTextChange: setText }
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

export const Conversation: Story = {};

/** With the sidebar hidden from the header, the page's surface takes the whole width. */
export const SidebarHidden: Story = {
  args: { sidebar: { ...sidebar, open: false } },
};

/** On a narrow window the open sidebar is a drawer lifted over the page's surface. */
export const SidebarDrawer: Story = {
  args: { sidebar: { ...sidebar, drawer: true } },
  globals: { viewport: { value: "mobile1" } },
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
    icon: { status: "cloud-upload" },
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
      icon: { status: "cloud-sync" },
      status: "neutral",
      group: "live",
      selected: false,
    }),
    topRight: [
      {
        tab: "Sync",
        label: "Synced",
        icon: "cloud-sync",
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

export const Dark: Story = { globals: { mode: "dark" } };
