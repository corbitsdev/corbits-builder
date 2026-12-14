import type { Meta, StoryObj } from "@storybook/react-vite";
import { createRef, useState, type ReactNode } from "react";
import { expect, fn, userEvent, waitFor, within } from "storybook/test";
import { wording } from "../../../config.ts";
import { AppView } from "../../../App.view.tsx";
import app from "../../../App.stories.tsx";
import type { PlanView } from "@corbits-builder/schemas/plan";
import type { ArtifactPaneProps } from "../pane/artifact-pane.tsx";
import documentPane, {
  AppAndManual as appAndManual,
  Concepts as conceptTabs,
  Loading as loadingDocument,
  ReadError as failedDocument,
} from "../pane/artifact-pane.stories.tsx";
import {
  coordinatorPlan,
  planGroup,
  planning,
  planStep,
} from "../sidebar/project-outline.fixtures.ts";
import {
  fileRows,
  projectOutline,
  type OutlineAppState,
} from "../sidebar/project-outline.ts";
import designer from "@plugins/designer/package.json";
import choose, {
  text as chooseText,
} from "@plugins/designer/src/choose/definition.ts";
import ChooseView from "@plugins/designer/src/choose/view.tsx";
import designApplication from "@plugins/designer/src/design-application/definition.ts";
import DesignApplicationView from "@plugins/designer/src/design-application/view.tsx";
import writer from "@plugins/writer/package.json";
import approve from "@plugins/writer/src/approve/definition.ts";
import ApproveView from "@plugins/writer/src/approve/view.tsx";
import publish from "@plugins/publish/package.json";
import confirm from "@plugins/publish/src/confirm/definition.ts";
import ConfirmView from "@plugins/publish/src/confirm/view.tsx";
import review from "@plugins/designer/src/review/definition.ts";
import ReviewView from "@plugins/designer/src/review/view.tsx";
import { DESIGN_MEDIA_TYPE } from "../design/design-bundle.ts";
import { sampleDesign } from "../design/sample-design.ts";
import { question } from "../prompt/prompt-box.fixtures.ts";
import { ScreenStory, storyScreen } from "../screens/screen-story.tsx";
import { LIVE_TAB, MOCKUP_TAB } from "../tab-follow.ts";
import { RoomThread } from "../chat/transcript.tsx";
import writtenDocument, {
  Comparing as comparingVersions,
  OlderVersion as olderVersion,
} from "../documents/written-document.stories.tsx";
import {
  WrittenDocumentView,
  type WrittenDocumentViewProps,
} from "../documents/written-document.view.tsx";
import type { RoomComposer } from "../prompt/prompt-box.view.tsx";
import {
  RoomView,
  type RoomContent,
  type RoomViewProps,
} from "./room.view.tsx";
import thread, {
  Thinking as coordinatorThinking,
} from "../chat/transcript.stories.tsx";

// Holds what the room asks its host to keep: the words being typed, whether the project view is
// open, the document it reads, the tab it shows, the step opened from the plan and whether the
// sidebar is out.
function Room(args: RoomViewProps) {
  const { dock, documentPane: pane, sidebar } = args;
  const [text, setText] = useState(dock.kind === "composer" ? dock.text : "");
  const [projectOpen, setProjectOpen] = useState(args.layout.projectOpen);
  const [selectedId, setSelectedId] = useState(pane.selectedId);
  const [openTab, setOpenTab] = useState(pane.openTab ?? null);
  const [shown, setShown] = useState<string | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(sidebar.open);
  const [step, setStep] = useState<string | null>(null);
  const open = (tab: string) => {
    setOpenTab({ value: tab });
    setProjectOpen(true);
  };
  const onScreen = projectOpen ? shown : null;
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
          open: sidebarOpen,
          onToggleSidebar: () => setSidebarOpen(!sidebarOpen),
          plan: {
            ...sidebar.plan,
            selected: onScreen === null ? null : step,
            onOpenStep: (id, tab) => {
              setStep(id);
              open(tab);
            },
          },
          files:
            sidebar.files === undefined
              ? undefined
              : { files: sidebar.files.files, shown: onScreen, onOpen: open },
          sections:
            sidebar.sections === undefined
              ? undefined
              : {
                  sections: sidebar.sections.sections.map((section) => ({
                    ...section,
                    selected: section.id === onScreen,
                  })),
                  onOpen: open,
                },
        }}
        documentPane={{
          ...pane,
          openTab,
          onShownChange: setShown,
          selectedId,
          state: selectedId === null ? undefined : pane.state,
          onSelect: setSelectedId,
        }}
      />
    </div>
  );
}

// The project's outline as the room's model reads it from what the project view shows.
function outlineOf(
  pane: Partial<ArtifactPaneProps>,
  plan: PlanView["steps"] = planning.plan,
  app?: OutlineAppState,
) {
  return projectOutline({
    plan,
    documents: pane.documents ?? [],
    app: { shown: (pane.liveApp ?? null) !== null, state: app },
  });
}

// The sidebar as the room's model would hand it over for what the project view shows.
function sidebarOf(
  pane: Partial<ArtifactPaneProps>,
  plan: PlanView["steps"] = planning.plan,
  app?: OutlineAppState,
): RoomContent["sidebar"] {
  const outline = outlineOf(pane, plan, app);
  return {
    project: "Bakery orders",
    open: true,
    drawer: false,
    onToggleSidebar: fn(),
    onHome: fn(),
    onPreferences: fn(),
    plan: {
      plan: outline.plan,
      selected: null,
      waitsOn: null,
      onOpenStep: fn(),
    },
    files: {
      files: fileRows(pane.documents ?? []),
      shown: null,
      onOpen: fn(),
    },
    sections:
      outline.app === "not_built"
        ? undefined
        : {
            sections: [
              {
                id: LIVE_TAB,
                label: wording.projectShell.preview,
                icon: "monitor-play",
                selected: false,
              },
            ],
            onOpen: fn(),
          },
  };
}

const composer: RoomComposer & { kind: "composer" } = {
  kind: "composer",
  text: "",
  onTextChange: fn(),
  onSend: fn(),
  placeholder: wording.composer.reply,
  inputRef: createRef(),
  working: false,
  busy: false,
  disabled: false,
  needsProvider: false,
  onEnableAi: fn(),
  attachments: {
    files: [],
    accept: "text/plain,image/png",
    fault: null,
    onAdd: fn(),
    onRemove: fn(),
  },
  sendFault: null,
  restarts: null,
  suggestedReplies: [],
  onReply: fn(),
  sendLabel: null,
  status: null,
  onStop: fn(),
};

// One of the pane's own stories as the room takes it: what the pane shows, its parts, and the
// sidebar that lists them.
function paneOf(story: Partial<ArtifactPaneProps> = {}) {
  const pane = { ...documentPane.args, ...story };
  return { documentPane: pane, paneParts: pane, sidebar: sidebarOf(pane) };
}

const layout: RoomViewProps["layout"] = {
  projectReady: false,
  projectOpen: false,
  documentGround: "white",
  waitedOnShown: false,
  onCloseProject: fn(),
};

// The room once the first documents are filed: the conversation still fills the room, and the
// sidebar's files open them over it.
const withDocuments = {
  layout: { ...layout, projectReady: true },
  ...paneOf(),
} satisfies Partial<RoomViewProps>;

const meta = {
  title: "Screens/Workspace/Room",
  component: RoomView,
  parameters: { layout: "fullscreen" },
  args: {
    title: "Bakery orders",
    layout,
    conversation: {
      thread: thread.args,
      empty: null,
    },
    dock: composer,
    ...paneOf(),
    topRight: [],
    sidebar: sidebarOf({}, []),
    paneRef: createRef(),
    waiting: null,
    space: null,
    pluginSpace: null,
  },
  render: (args) => <Room {...args} />,
} satisfies Meta<typeof RoomView>;

export default meta;
type Story = StoryObj<typeof meta>;

const conversation = meta.args.conversation;

/** A project just started: nothing said and nothing filed, so the conversation is the whole room. */
export const NewProject: Story = {
  args: {
    conversation: {
      ...conversation,
      thread: { ...thread.args, turns: [] },
      empty: "new",
    },
  },
};

/** Talking with the coordinator before anything is filed. */
export const Conversation: Story = {};

/**
 * A plan the coordinator wrote from plugin actions, with no ready-made plan: research, a question
 * for the person, then a command-line tool built and tried. Its steps make nothing the project view
 * opens, so the sidebar lists each unfinished one as it stands, and nothing more: the two finished
 * steps have cleared.
 */
export const CoordinatorPlan: Story = {
  args: { sidebar: sidebarOf({}, coordinatorPlan.plan) },
  play: async ({ canvasElement }) => {
    const plan = within(canvasElement).getByRole("tree");
    const steps = within(plan).getAllByRole("treeitem");
    await expect(steps.map((step) => step.getAttribute("title"))).toEqual(
      coordinatorPlan.plan
        .filter((step) => !step.finished)
        .map((step) => step.title),
    );
  },
};

/**
 * The build's plan finished and a publish plan under way: the finished plan's steps have cleared,
 * and the sidebar lists only the steps of the plan still open.
 */
export const FinishedPlanCleared: Story = {
  args: {
    sidebar: sidebarOf({}, [
      planGroup(
        "web-app",
        "Build a web app",
        [planStep("build", "done", { title: "Build the app" })],
        { state: "done", finished: true, plan: "web-app" },
      ),
      planGroup("publish", "Publish the app", [
        planStep("ready", "failed", { title: "Check your app is ready" }),
        planStep("send", "not_started", { title: "Publish the app" }),
      ]),
    ]),
  },
};

/**
 * A request too small to plan, such as a change of font: the coordinator saved no plan, so the
 * sidebar shows no plan at all.
 */
export const NoPlan: Story = {
  args: { sidebar: sidebarOf({}, []) },
  play: async ({ canvasElement }) => {
    await expect(within(canvasElement).queryByRole("tree")).toBeNull();
  },
};

export const CoordinatorThinking: Story = {
  args: {
    conversation: {
      ...conversation,
      thread: { ...thread.args, ...coordinatorThinking.args },
    },
    // The coordinator's own turn cannot be stopped, so Send stays while the pill says it thinks.
    dock: {
      ...composer,
      status: { state: "working", label: wording.promptBox.status.thinking },
    },
  },
};

/** A specialist is at work: the pill says what it does, and Stop, red, stands where Send was. */
export const SpecialistWorking: Story = {
  args: {
    dock: {
      ...composer,
      working: true,
      status: { state: "working", label: "Writing the Problem brief" },
    },
  },
};

/** A newer version is filed: the pill says so, and its button opens it. */
export const NewVersionReady: Story = {
  args: {
    ...withDocuments,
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

/** Work stopped since the person last wrote: the pill says what, and offers to try again. */
export const WorkFailed: Story = {
  args: {
    dock: {
      ...composer,
      status: {
        state: "ready",
        label: wording.promptBox.status.stopped("Writing the Problem brief"),
        action: wording.promptBox.status.tryAgain,
        onAction: fn(),
      },
    },
  },
};

/** A tool asks before it runs: the ask waits in the prompt box, Yes where Send stands. */
export const ApprovalWaiting: Story = {
  args: {
    ...withDocuments,
    dock: {
      ...composer,
      placeholder: wording.approval.composerPlaceholder,
    },
    waiting: {
      kind: "approval",
      approval: {
        approvalId: "approval-1",
        toolName: "run_shell",
        subject: "bun run build",
      },
      disabled: false,
      error: null,
      typedYes: null,
      onDecide: fn(),
    },
  },
};

/** The coordinator's question waits in the prompt box; the person's own words answer it too. */
export const QuestionsOpen: Story = {
  args: {
    dock: {
      ...composer,
      placeholder: wording.questions.composerPlaceholder,
    },
    waiting: {
      kind: "question",
      question,
      disabled: false,
      onAnswer: fn(() => Promise.resolve(true)),
    },
  },
};

/** A step the person asked to be consulted on waits for their go-ahead in the prompt box. */
export const StepGoAhead: Story = {
  args: {
    dock: {
      ...composer,
      placeholder: wording.promptBox.waiting.stepPlaceholder,
    },
    waiting: {
      kind: "step",
      title: "Build the app",
      busy: false,
      onGoAhead: fn(),
    },
  },
};

/** The coordinator's last message offered answers; each is sent as it is. */
export const SuggestedReplies: Story = {
  args: {
    dock: {
      ...composer,
      suggestedReplies: ["The owner", "Counter staff"],
    },
  },
};

/** A file waits in the composer, and another was too big to take. */
export const AttachmentAndFault: Story = {
  args: {
    dock: {
      ...composer,
      text: "Here is last Saturday's order sheet.",
      attachments: {
        ...composer.attachments,
        files: [
          {
            id: "orders",
            name: "saturday-orders.csv",
            mediaType: "text/plain",
            size: 18_400,
          },
        ],
        fault: wording.attach.tooLarge("oven-manual.pdf", 10_000_000),
      },
    },
  },
};

export const SendFailed: Story = {
  args: {
    dock: {
      ...composer,
      text: "Can you start on the plan?",
      sendFault: "That message was not sent.",
    },
  },
};

/** The message changes a document work already builds from: one line says what sending restarts. */
export const EarlierDocumentCaution: Story = {
  args: {
    ...withDocuments,
    dock: {
      ...composer,
      text: "Change the problem brief: we also take orders by email.",
      restarts: wording.earlierDocument.restarts("the design"),
    },
  },
};

/** No model provider is connected, so the box offers Enable AI in place of sending. */
export const NoProvider: Story = {
  args: {
    conversation: {
      ...conversation,
      thread: { ...thread.args, turns: [] },
      empty: "new",
    },
    dock: { ...composer, needsProvider: true },
  },
};

/** The project has no model to run on, which only Settings can settle. */
export const ModelNeeded: Story = {
  args: {
    dock: {
      kind: "modelNeeded",
      message: "Choose a model profile for this project.",
      onOpenSettings: fn(),
      onRetry: fn(),
    },
  },
};

/** The coordinator is starting; the person does not start it by typing. */
export const Starting: Story = {
  args: {
    conversation: {
      ...conversation,
      thread: { ...thread.args, turns: [] },
    },
    dock: { kind: "starting" },
  },
};

export const StartFailed: Story = {
  args: {
    conversation: {
      ...conversation,
      thread: { ...thread.args, turns: [] },
    },
    dock: {
      kind: "startFailed",
      message: wording.message.coordinatorNotStarted,
      onRetry: fn(),
    },
  },
};

/** An archived project is read-only until it is restored. */
export const Archived: Story = {
  args: {
    ...withDocuments,
    ...paneOf(),
    dock: {
      kind: "archived",
      restoring: false,
      fault: null,
      onRestore: fn(),
    },
  },
};

export const ArchivedHubNotAnswering: Story = {
  ...Archived,
  render: (args) => (
    <AppView
      {...app.args}
      current="project"
      hub={{ state: "notAnswering" }}
      setupFault="Failed to fetch"
      page={<RoomView {...args} />}
    />
  ),
};

export const ArchivedRestoring: Story = {
  args: {
    ...withDocuments,
    ...paneOf(),
    dock: {
      kind: "archived",
      restoring: true,
      fault: null,
      onRestore: fn(),
    },
  },
};

/** Documents are filed; the conversation fills the room and the sidebar's files open them. */
export const WithDocument: Story = { args: withDocuments };

/** The project view open over the room, the prompt box still at its foot. */
export const ProjectOpen: Story = {
  args: {
    ...withDocuments,
    layout: { ...withDocuments.layout, projectOpen: true },
  },
};

/** The view's corner button puts it away like a full-screen modal, back to the conversation. */
export const BackToChat: Story = {
  ...ProjectOpen,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: wording.conversation.backToChat }),
    );
    await expect(
      canvasElement.querySelector('[data-slot="room-project"]'),
    ).toHaveAttribute("hidden");
  },
};

export const DocumentLoading: Story = {
  args: {
    ...withDocuments,
    ...paneOf(loadingDocument.args),
  },
};

export const DocumentFailed: Story = {
  args: {
    ...withDocuments,
    ...paneOf(failedDocument.args),
  },
};

/** The app is being built: it runs in the open project view, beside the plan it is built from and its manual. */
export const AppBuilt: Story = {
  args: {
    ...ProjectOpen.args,
    ...paneOf({ ...appAndManual.args, openTab: { value: LIVE_TAB } }),
  },
};

/** The designers' concepts are filed, each a row under the design. */
export const ChoosingADesign: Story = {
  args: {
    ...withDocuments,
    ...paneOf(conceptTabs.args),
  },
};

const published = [
  {
    tab: "Publish",
    label: "Published",
    mark: "done" as const,
    icon: "cloud-check" as const,
    tone: "success" as const,
    onOpen: fn(),
  },
];

/**
 * A plugin's tab says where its work stands at the room's top right, and opens from there: the
 * plugin's icon, its word and its dot. Published, the app is up to date.
 */
export const TabStatus: Story = {
  args: { ...withDocuments, topRight: published },
};

/** Not published yet: the corner offers to put the app up. */
export const TabStatusUnpublished: Story = {
  args: {
    ...withDocuments,
    topRight: [
      {
        tab: "Publish",
        label: "Publish",
        icon: "cloud-upload",
        tone: "neutral",
        onOpen: fn(),
      },
    ],
  },
};

/** Changes saved since the last publish: the corner says the app online is behind. */
export const TabStatusChanges: Story = {
  args: {
    ...withDocuments,
    topRight: [
      {
        tab: "Publish",
        label: "Publish changes",
        icon: "cloud-sync",
        tone: "warning",
        onOpen: fn(),
      },
    ],
  },
};

export const TabStatusDark: Story = {
  args: { ...withDocuments, topRight: published },
  globals: { mode: "dark" },
};

// Enough turns that the conversation scrolls, so its scrollbar shows beside the corner.
const longThread = Array.from({ length: 6 }, (_, index) => [
  {
    role: "person" as const,
    text: "Can the order form ask for a pickup time as well as the date?",
    at: index * 2 + 1,
  },
  {
    role: "assistant" as const,
    text: "Yes. The form asks for a date, then offers the times the bakery is open that day, so nobody picks a time when the shop is shut.",
    at: index * 2 + 2,
  },
]).flat();

/** Publishing waits on the person: the corner says so in words, and the turns scroll beside it. */
export const TabStatusNeedsYou: Story = {
  args: {
    ...withDocuments,
    conversation: {
      ...conversation,
      thread: { ...conversation.thread, turns: longThread },
    },
    topRight: [
      {
        tab: "Publish",
        label: "Publishing needs you",
        mark: "needs_you",
        icon: "cloud-upload",
        onOpen: fn(),
      },
    ],
  },
};

/** With the sidebar collapsed, the corner keeps its place. */
export const TabStatusSidebarCollapsed: Story = {
  args: {
    ...TabStatus.args,
    sidebar: { ...withDocuments.sidebar, open: false },
  },
};

const appArgs = paneOf(appAndManual.args);

/** The app is up with the hub keeping it while the project is open; the sidebar's Preview row opens it. */
export const AppRunning: Story = {
  args: {
    ...withDocuments,
    ...appArgs,
    sidebar: sidebarOf(appArgs.documentPane, planning.plan, "running"),
  },
};

/** Over a written page the tab's status is next to the close button, so it can still be clicked. */
export const TabStatusOverDocument: Story = {
  args: {
    ...TabStatus.args,
    layout: { ...withDocuments.layout, projectOpen: true },
  },
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.conversation.tabStatus("Publish", "Published"),
      }),
    );
    await expect(args.topRight[0]?.onOpen).toHaveBeenCalled();
  },
};

/** Over the preview too, beside the close button. */
export const TabStatusOverPreview: Story = {
  args: {
    ...AppBuilt.args,
    topRight: published,
  },
  play: async ({ args, canvasElement }) => {
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.conversation.tabStatus("Publish", "Published"),
      }),
    );
    await expect(args.topRight[0]?.onOpen).toHaveBeenCalled();
  },
};

/** The sidebar collapsed: the project's name keeps the room's corner, with the toggle under it. */
export const SidebarCollapsed: Story = {
  args: {
    ...withDocuments,
    sidebar: { ...withDocuments.sidebar, open: false },
  },
};

/** Collapsed while the coordinator's plan is under way: the plan stays in sight under the name. */
export const SidebarCollapsedPlanUnderWay: Story = {
  args: { sidebar: { ...sidebarOf({}, coordinatorPlan.plan), open: false } },
};

/**
 * Collapsed beside the open project view. The sidebar keeps its own column, so its plan and the
 * page's contents, in the page's margin, are both in sight.
 */
export const SidebarCollapsedProjectOpen: Story = {
  args: {
    ...ProjectOpen.args,
    sidebar: { ...withDocuments.sidebar, open: false },
  },
};

/**
 * A file opened from the sidebar brings the project view over the conversation, and what the
 * person had half typed stays in the box.
 */
export const OpenFileKeepsMessage: Story = {
  args: {
    ...withDocuments,
    dock: { ...composer, text: "Also take orders by" },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // A file opens from its visible line, not the item around it, which also holds a folder's files.
    await userEvent.click(
      within(canvas.getByRole("treeitem", { name: "Problem brief" })).getByText(
        "Problem brief",
      ),
    );
    await expect(
      canvasElement.querySelector('[data-slot="room-project"]'),
    ).not.toHaveAttribute("hidden");
    // The box stays where it was, over the project view, with what was typed.
    await expect(canvas.getByRole("textbox")).toHaveValue(
      "Also take orders by",
    );
  },
};

export const ProjectOpenDark: Story = {
  ...ProjectOpen,
  globals: { mode: "dark" },
};

// The project view open on the brief, with the conversation behind the prompt box to pull up.
const chatBehindBox = {
  ...ProjectOpen.args,
  chat: <RoomThread {...thread.args} />,
} satisfies Partial<RoomViewProps>;

/** The chat over the project view, which is shown only while pulled up. */
const chatHistory = (canvasElement: HTMLElement) =>
  canvasElement.querySelector(
    '[data-slot="room-dock"] [data-slot="chat-history"]',
  );

/** Pulls the chat up from the handle, as the keyboard does it, so it opens at once. */
async function openChat(canvasElement: HTMLElement) {
  const handle = canvasElement.querySelector<HTMLElement>(
    '[data-slot="room-dock"] [data-slot="pull-handle"]',
  );
  if (handle === null) throw new Error("No handle on the box");
  handle.focus();
  await userEvent.keyboard("{ArrowUp}");
  await waitFor(() =>
    expect(chatHistory(canvasElement)).not.toHaveAttribute("hidden"),
  );
}

/** Over the project view the box has a handle on its top edge; the chat waits behind it. */
export const ChatSheetClosed: Story = { args: chatBehindBox };

/**
 * The chat pulled up over the page, the box where it was; the page still shows above it. The first
 * line starts right under the two controls, with no empty band between them.
 */
export const ChatSheetOpen: Story = {
  args: chatBehindBox,
  play: async ({ canvasElement }) => {
    await openChat(canvasElement);
    const history = chatHistory(canvasElement);
    const put = within(canvasElement).getByRole("button", {
      name: wording.promptBox.chat.putBack,
    });
    const first = history?.querySelector('[data-slot="conversation-item"]');
    if (!first) throw new Error("No first line in the chat");
    await expect(
      first.getBoundingClientRect().top - put.getBoundingClientRect().bottom,
    ).toBeLessThan(16);
  },
};

/**
 * Pulled up over a design, the chat lies over it as it does over a written page: the design keeps
 * its size beneath it, and the design's floating bar steps aside rather than stand over the design
 * on the sheet's top edge.
 */
export const ChatSheetOverDesign: Story = {
  args: {
    ...ChoosingADesign.args,
    layout: { ...withDocuments.layout, projectOpen: true },
    chat: <RoomThread {...thread.args} />,
  },
  play: async ({ canvasElement }) => {
    const project = canvasElement.querySelector<HTMLElement>(
      '[data-slot="room-project"]',
    );
    const pane = project?.querySelector<HTMLElement>(
      '[data-slot="artifact-pane"]',
    );
    if (!project || !pane) throw new Error("No project view");
    // The design's own bar, once its pane has opened and faded in.
    const bar = () =>
      project.querySelector(
        '[data-slot="panel-pane"][data-state="active"] [data-slot="pane-bar"][data-floating]',
      );
    await waitFor(() => expect(bar()).toBeVisible());
    await openChat(canvasElement);
    await expect(pane.getBoundingClientRect().height).toBe(
      project.getBoundingClientRect().height,
    );
    await expect(bar()).not.toBeVisible();
  },
};

/**
 * Full screen is the room's own conversation: the project view is put away and the box, with what
 * was typed, is back under the turns. Project opens the view again.
 */
export const ChatSheetFullScreen: Story = {
  args: {
    ...chatBehindBox,
    dock: { ...composer, text: "Also take orders by" },
  },
  play: async ({ canvasElement }) => {
    await openChat(canvasElement);
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.promptBox.chat.fullScreen,
      }),
    );
    await waitFor(() =>
      expect(
        canvasElement.querySelector('[data-slot="room-project"]'),
      ).toHaveAttribute("hidden"),
    );
    await expect(within(canvasElement).getByRole("textbox")).toHaveValue(
      "Also take orders by",
    );
  },
};

/**
 * The box is the same box with the chat up or put back: what was typed stays, and Escape puts the
 * chat back with the cursor in the words.
 */
export const ChatSheetKeepsMessage: Story = {
  args: chatBehindBox,
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole("textbox");
    await userEvent.type(box, "Also take orders by");
    await openChat(canvasElement);
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(chatHistory(canvasElement)).toHaveAttribute("hidden"),
    );
    await expect(box).toHaveFocus();
    await expect(box).toHaveValue("Also take orders by");
    // The project view stays open: the first Escape was the chat's.
    await expect(
      canvasElement.querySelector('[data-slot="room-project"]'),
    ).not.toHaveAttribute("hidden");
  },
};

/** At phone width the sheet keeps its inset around the box over the page. */
export const ChatSheetNarrow: Story = {
  ...ChatSheetOpen,
  args: {
    ...chatBehindBox,
    sidebar: { ...withDocuments.sidebar, open: false, drawer: true },
  },
  globals: { viewport: { value: "mobile1" } },
};

export const ChatSheetClosedDark: Story = {
  ...ChatSheetClosed,
  globals: { mode: "dark" },
};

export const ChatSheetOpenDark: Story = {
  ...ChatSheetOpen,
  globals: { mode: "dark" },
};

/** Too narrow for the sidebar beside the page, it waits as a drawer behind its toggle. */
export const Narrow: Story = {
  args: {
    ...withDocuments,
    sidebar: { ...withDocuments.sidebar, open: false, drawer: true },
  },
  globals: { viewport: { value: "mobile1" } },
};

/** The drawer out over the room, the pane starting below its title row. */
export const NarrowDrawer: Story = {
  ...Narrow,
  args: {
    ...withDocuments,
    sidebar: { ...withDocuments.sidebar, drawer: true },
  },
};

export const NarrowDrawerDark: Story = {
  ...NarrowDrawer,
  globals: { ...Narrow.globals, mode: "dark" },
};

const chooseScreen = storyScreen(
  "@corbits-builder/designer choose",
  designer.builder.actions["choose"],
  { screen: choose, view: ChooseView, data: undefined },
);

/**
 * A screen its plugin draws for the page waits: it takes the whole page over the conversation at
 * once, with no Close, and the box floating over its foot holds the screen's forward action where
 * Send is.
 */
export const ScreenWaiting: Story = {
  args: {
    waiting: {
      kind: "screen",
      title: "Choose a design",
      decides: false,
    },
    space: {
      key: "screen:story",
      title: "Choose a design",
      place: "page",
      shows: null,
      opensOverProject: false,
    },
    pluginSpace: (
      <ScreenStory
        screen={chooseScreen}
        state="open"
        input={{}}
        project={{}}
        draft={{ concept: "Crisp", version: 1, comments: [] }}
        inSpace
      />
    ),
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const space = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>(
        '[data-slot="plugin-space"]',
      );
      if (found === null) throw new Error("No plugin space");
      return found;
    });
    await expect(
      canvas.queryByRole("button", {
        name: wording.promptBox.waiting.openScreen,
      }),
    ).not.toBeInTheDocument();
    await expect(
      within(space).queryByRole("button", { name: "Close" }),
    ).not.toBeInTheDocument();
    // The screen takes the whole page over the conversation down to the page foot under the box.
    const sheet = space.closest('[data-slot="room-space-sheet"]');
    if (sheet === null) throw new Error("No page for the screen");
    const main = canvasElement.querySelector('[data-slot="room-main"]');
    if (main === null) throw new Error("No room main");
    // Measured once the page has risen into place: while it rises it is drawn a little smaller.
    await Promise.all(sheet.getAnimations().map((each) => each.finished));
    const shape = space.getBoundingClientRect();
    await expect(shape.width).toBe(main.getBoundingClientRect().width);
    await expect(Math.round(shape.bottom)).toBe(
      Math.round(main.getBoundingClientRect().bottom),
    );
  },
};

const designApplicationScreen = storyScreen(
  "@corbits-builder/designer design-application",
  designer.builder.actions["design-application"],
  { screen: designApplication, view: DesignApplicationView, data: undefined },
);

/** Quick designs reach the page foot with the prompt box floating over them. */
export const ScreenUnderPromptBox: Story = {
  args: {
    ...ScreenWaiting.args,
    waiting: { kind: "screen", title: "Choose the look", decides: false },
    space: {
      key: "screen:story",
      title: "Choose the look",
      place: "page",
      shows: null,
      opensOverProject: false,
    },
    pluginSpace: (
      <ScreenStory
        screen={designApplicationScreen}
        state="open"
        input={{}}
        project={{}}
        draft={{}}
        inSpace
      />
    ),
  },
  play: async ({ canvasElement }) => {
    const screen = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>(
        '[data-slot="design-application"]',
      );
      if (found === null) throw new Error("No quick designs");
      return found;
    });
    const sheet = screen.closest('[data-slot="room-space-sheet"]');
    const main = canvasElement.querySelector('[data-slot="room-main"]');
    const dock = canvasElement.querySelector('[data-slot="room-dock"]');
    if (sheet === null || main === null || dock === null)
      throw new Error("No room page");
    await Promise.all(sheet.getAnimations().map((each) => each.finished));
    // The space around the screen reaches the foot however the screen lays out, so this measures
    // what scrolls inside it.
    const scroller = scrollerIn(screen);
    await expect(Math.round(scroller.getBoundingClientRect().bottom)).toBe(
      Math.round(main.getBoundingClientRect().bottom),
    );
    const last = within(scroller).getAllByRole("radio").at(-1);
    if (last === undefined) throw new Error("No designs");
    last.focus();
    await expect(
      Math.round(last.getBoundingClientRect().bottom),
    ).toBeLessThanOrEqual(Math.round(dock.getBoundingClientRect().top));
  },
};

/** The first element inside that scrolls up and down. */
function scrollerIn(root: HTMLElement): HTMLElement {
  for (const each of root.querySelectorAll<HTMLElement>("*")) {
    const { overflowY } = getComputedStyle(each);
    if (overflowY === "auto" || overflowY === "scroll") return each;
  }
  throw new Error("Nothing scrolls");
}

// Shuts the screen over the conversation, which leaves its card waiting in the box.
async function closeScreen(canvasElement: HTMLElement) {
  await userEvent.click(
    await within(canvasElement).findByRole("button", {
      name: wording.conversation.backToChat,
    }),
  );
  await waitFor(() =>
    expect(
      canvasElement.querySelector('[data-slot="room-space-sheet"]'),
    ).toBeNull(),
  );
}

/**
 * Closed like a full-screen modal, the screen goes back to the conversation and waits in the box,
 * where Open brings it back.
 */
export const ScreenClosesToBox: Story = {
  ...ScreenWaiting,
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await closeScreen(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.promptBox.waiting.openScreen,
      }),
    );
    await waitFor(() =>
      expect(
        canvasElement.querySelector('[data-slot="room-space-sheet"]'),
      ).not.toBeNull(),
    );
  },
};

const approveScreen = storyScreen(
  "@corbits-builder/writer approve",
  writer.builder.actions["approve"],
  { screen: approve, view: ApproveView, data: undefined },
);

const confirmScreen = storyScreen(
  "@corbits-builder/publish confirm",
  publish.builder.actions["confirm"],
  { screen: confirm, view: ConfirmView, data: undefined },
);

/** Approving documents is asked in the box, with Approve where Send is. */
export const ApproveInBox: Story = {
  args: {
    waiting: {
      kind: "screen",
      title: "Approve the documents",
      decides: true,
    },
    space: {
      key: "screen:approve",
      title: "Approve the documents",
      place: "box",
      shows: null,
      opensOverProject: false,
    },
    pluginSpace: (
      <ScreenStory
        screen={approveScreen}
        state="open"
        input={{ kinds: ["build_plan"] }}
        project={{}}
        output={{
          approved: [
            { kind: "build_plan", artifactId: "artifact-plan", version: 2 },
          ],
        }}
      />
    ),
  },
  play: async ({ canvasElement }) => {
    const box = canvasElement.querySelector<HTMLElement>(
      '[data-slot="composer"]',
    );
    await expect(box).not.toBeNull();
    if (box === null) return;
    await expect(
      within(box).getByText("Review the build plan"),
    ).toBeInTheDocument();
    await expect(
      canvasElement.querySelector('[data-slot="plugin-space"]'),
    ).toBeNull();
  },
};

export const ApproveInBoxDark: Story = {
  ...ApproveInBox,
  globals: { mode: "dark" },
};

/** While a screen loads its project data, the box shows placeholder rows at the card's inset. */
export const ScreenInBoxLoading: Story = {
  args: {
    waiting: { kind: "screen", title: "Publish your app?", decides: true },
    space: {
      key: "screen:confirm",
      title: "Publish your app?",
      place: "box",
      shows: null,
      opensOverProject: false,
    },
    pluginSpace: (
      <ScreenStory
        screen={confirmScreen}
        state="open"
        input={{ plan: "publish-to-server" }}
        project={{}}
        loading
      />
    ),
  },
  play: async ({ canvasElement }) => {
    const box = canvasElement.querySelector<HTMLElement>(
      '[data-slot="composer"]',
    );
    if (box === null) throw new Error("No prompt box");
    await expect(
      within(box).getByRole("status", {
        name: wording.questions.screenLoading,
      }),
    ).toBeInTheDocument();
  },
};

/**
 * Over the document it asks to approve, the box shows only the card's title above the words, with
 * Approve where Send is. The card's summary and document chip would repeat the page.
 */
export const ApproveOverDocument: Story = {
  args: {
    ...withDocuments,
    ...ApproveInBox.args,
    waiting: {
      kind: "screen",
      title: "Approve the build plan",
      decides: true,
    },
    layout: { ...withDocuments.layout, projectOpen: true, waitedOnShown: true },
  },
  play: async ({ canvasElement }) => {
    const box = canvasElement.querySelector<HTMLElement>(
      '[data-slot="room-dock"] [data-slot="composer"]',
    );
    if (box === null) throw new Error("No prompt box over the page");
    // The room fades in as it opens.
    await waitFor(() =>
      expect(
        within(box).getByRole("textbox", { name: "Message" }),
      ).toBeVisible(),
    );
    await expect(box.querySelector('[data-slot="card-ask"]')).toBeVisible();
    // Only the card's buttons come into the box; the rest of it is not drawn there at all.
    await expect(
      box.querySelector('[data-slot="approve-documents"]'),
    ).toBeNull();
    await expect(
      within(box).getByRole("button", { name: "Approve" }),
    ).toBeVisible();
  },
};

/**
 * Over a page other than the one it asks to approve, the card shows in the box, so the person can
 * read what Approve agrees to.
 */
export const ApproveOverOtherPage: Story = {
  args: {
    ...withDocuments,
    ...ApproveInBox.args,
    layout: { ...withDocuments.layout, projectOpen: true },
  },
  play: async ({ canvasElement }) => {
    const box = canvasElement.querySelector<HTMLElement>(
      '[data-slot="room-dock"] [data-slot="composer"]',
    );
    if (box === null) throw new Error("No prompt box over the page");
    await expect(
      box.querySelector('[data-slot="composer-panel"]'),
    ).not.toHaveAttribute("hidden");
    // The card fades in as it comes into the box.
    await waitFor(() =>
      expect(within(box).getByText("Review the build plan")).toBeVisible(),
    );
    await expect(
      within(box).getByRole("button", { name: "Approve" }),
    ).toBeVisible();
  },
};

/** A comment on the documents is no approval: Approve gives way to Make changes, which sends it. */
export const ApproveWithComments: Story = {
  args: {
    ...ApproveInBox.args,
    dock: {
      ...composer,
      comments: 1,
      onSendComments: fn(),
      onShowComments: fn(),
      onRemoveComments: fn(),
      commentsBlocked: null,
      commentsSending: false,
      sendLabel: wording.promptBox.waiting.makeChanges,
    },
  },
  play: async ({ args, canvasElement }) => {
    const box = canvasElement.querySelector<HTMLElement>(
      '[data-slot="composer"]',
    );
    if (box === null) throw new Error("No prompt box");
    await expect(
      within(box).queryByRole("button", { name: "Approve" }),
    ).toBeNull();
    await userEvent.click(
      within(box).getByRole("button", {
        name: wording.promptBox.waiting.makeChanges,
      }),
    );
    if (args.dock.kind === "composer")
      await expect(args.dock.onSendComments).toHaveBeenCalled();
  },
};

/**
 * The chat pulled up over a page while a tall approval waits in the box: the history gives way, so
 * the card and the typing row under it stay on screen.
 */
export const ChatSheetOverApproval: Story = {
  args: { ...chatBehindBox, ...ApproveInBox.args },
  play: async ({ canvasElement }) => {
    await openChat(canvasElement);
    const field = canvasElement.querySelector(
      '[data-slot="room-dock"] [data-slot="prompt-input"]',
    );
    if (field === null) throw new Error("No typing row in the box");
    await waitFor(() =>
      expect(field.getBoundingClientRect().bottom).toBeLessThanOrEqual(
        window.innerHeight,
      ),
    );
  },
};

/** With a look picked, Enter in the empty box answers with that look, as Use would. */
export const ChooseOnEnter: Story = {
  args: { ...ScreenWaiting.args },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const choice = await canvas.findByRole("region", {
      name: chooseText.title,
    });
    await userEvent.click(within(choice).getAllByRole("radio")[0]!);
    const use = await canvas.findByRole("button", {
      name: (name) => name.startsWith(chooseText.use("")),
    });
    await userEvent.click(canvas.getByRole("textbox", { name: "Message" }));
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(use).not.toBeInTheDocument());
  },
};

/**
 * Over the project view the box shows Open, which lays the screen over the page with the box
 * beneath; Escape puts it away again.
 */
export const ScreenWaitingProjectOpen: Story = {
  args: {
    ...ScreenWaiting.args,
    ...withDocuments,
    layout: { ...withDocuments.layout, projectOpen: true },
  },
  play: async ({ canvasElement }) => {
    const space = () =>
      canvasElement.querySelector('[data-slot="plugin-space"]');
    await expect(space()).toBeNull();
    await userEvent.click(
      within(canvasElement).getByRole("button", {
        name: wording.promptBox.waiting.openScreen,
      }),
    );
    await waitFor(() => expect(space()).not.toBeNull());
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(space()).toBeNull());
  },
};

/** A screen opened from the box gives way to a file opened from the sidebar, so the file is seen. */
export const ScreenGivesWayToSidebar: Story = {
  args: { ...ScreenWaitingProjectOpen.args },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const screen = () =>
      canvas.queryByRole("complementary", { name: chooseText.title });
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.promptBox.waiting.openScreen,
      }),
    );
    await waitFor(() => expect(screen()).toBeInTheDocument());
    const file = canvas.getByRole("treeitem", { name: "Product requirements" });
    await userEvent.click(within(file).getByText("Product requirements"));
    await waitFor(() => expect(screen()).not.toBeInTheDocument());
  },
};

const reviewScreen = storyScreen(
  "@corbits-builder/designer review",
  designer.builder.actions["review"],
  { screen: review, view: ReviewView, data: undefined },
);

// A filed design, its plan and its mockup each a row in Files.
const filedDesign = paneOf({
  documents: [
    ...(documentPane.args.documents ?? []),
    {
      id: "design",
      title: "Crisp",
      status: wording.documentStatus.drafted(1),
      unread: false,
    },
  ],
  selectedId: "design",
  state: {
    status: "ready",
    document: {
      title: "Crisp",
      mediaType: DESIGN_MEDIA_TYPE,
      content: JSON.stringify({ files: sampleDesign }),
      filedAt: "2026-10-30T12:00:00.000Z",
      version: 1,
      sha256: "b".repeat(64),
      before: null,
      versions: [{ version: 1, title: "Crisp", mediaType: DESIGN_MEDIA_TYPE }],
    },
  },
});

/**
 * With the design waiting for review, its mockup opens as the review, with Approve and the change
 * controls, and the box offers no Open for what is already on the page.
 */
export const ReviewWaitingOverMockup: Story = {
  args: {
    ...withDocuments,
    ...filedDesign,
    documentPane: {
      ...filedDesign.documentPane,
      openTab: { value: MOCKUP_TAB },
    },
    layout: { ...withDocuments.layout, projectOpen: true },
    waiting: { kind: "screen", title: "Review the design", decides: true },
    space: {
      key: "screen:review",
      title: "Review the design",
      place: "page",
      shows: MOCKUP_TAB,
      opensOverProject: true,
    },
    pluginSpace: (
      <ScreenStory
        screen={reviewScreen}
        state="open"
        input={{}}
        project={{}}
        inSpace
      />
    ),
  },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(
        canvasElement.querySelector('[data-slot="room-space-sheet"]'),
      ).not.toBeNull(),
    );
    await expect(
      within(canvasElement).queryByRole("button", {
        name: wording.promptBox.waiting.openScreen,
      }),
    ).not.toBeInTheDocument();
  },
};

/** Closed, the review goes back to the conversation; the mockup's row in Files opens it again. */
export const ReviewOpensFromFiles: Story = {
  ...ReviewWaitingOverMockup,
  play: async ({ canvasElement }) => {
    const sheet = () =>
      canvasElement.querySelector('[data-slot="room-space-sheet"]');
    const shown = await waitFor(() => {
      const found = sheet();
      if (!(found instanceof HTMLElement)) throw new Error("No review");
      return found;
    });
    await userEvent.click(
      within(shown).getByRole("button", {
        name: wording.conversation.backToChat,
      }),
    );
    await waitFor(() => expect(sheet()).toBeNull());
    await expect(
      canvasElement.querySelector('[data-slot="room-project"]'),
    ).not.toBeVisible();
    await userEvent.click(
      within(canvasElement).getByTitle("Crisp design mockup"),
    );
    await waitFor(() => expect(sheet()).not.toBeNull());
  },
};

/** Once the design is approved nothing waits, so its mockup opens as itself. */
export const MockupAfterApproval: Story = {
  args: {
    ...ReviewWaitingOverMockup.args,
    waiting: null,
    space: null,
    pluginSpace: null,
  },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector('[data-slot="room-space-sheet"]'),
    ).toBeNull();
  },
};

// A room narrower than the plugin space's column needs, as on a phone or a split window.
const narrow = {
  decorators: [
    (Story: () => ReactNode) => (
      <div style={{ width: 420, margin: "0 auto" }}>
        <Story />
      </div>
    ),
  ],
};

/** On a narrow room the screen takes the page the same way, with no Close and no Open. */
export const ScreenSheetNarrow: Story = {
  ...ScreenWaiting,
  ...narrow,
  play: async ({ canvas }) => {
    await expect(
      await canvas.findByRole("heading", { name: "Choose a design" }),
    ).toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", {
        name: wording.promptBox.waiting.openScreen,
      }),
    ).not.toBeInTheDocument();
    await expect(
      canvas.queryByRole("button", { name: "Close" }),
    ).not.toBeInTheDocument();
  },
};

export const QuestionsOpenNarrow: Story = { ...QuestionsOpen, ...narrow };

export const DarkQuestionsOpen: Story = {
  ...QuestionsOpen,
  globals: { mode: "dark" },
};

export const DarkApprovalWaiting: Story = {
  ...ApprovalWaiting,
  globals: { mode: "dark" },
};

export const DarkStepGoAhead: Story = {
  ...StepGoAhead,
  globals: { mode: "dark" },
};

export const DarkSpecialistWorking: Story = {
  ...SpecialistWorking,
  globals: { mode: "dark" },
};

export const DarkScreenWaiting: Story = {
  ...ScreenWaiting,
  globals: { mode: "dark" },
};

export const DarkScreenSheetNarrow: Story = {
  ...ScreenSheetNarrow,
  globals: { mode: "dark" },
};

/** The prompt box over the project view. */
const projectBox = (canvasElement: HTMLElement) =>
  canvasElement.querySelector<HTMLElement>(
    '[data-slot="room-dock"] [data-slot="composer"]',
  );

/** Waits until the words can be typed in. */
async function boxOpen(canvasElement: HTMLElement) {
  await waitFor(() => expect(projectBox(canvasElement)).not.toBeNull());
  const box = projectBox(canvasElement);
  if (box === null) throw new Error("No prompt box over the project view");
  await waitFor(() => expect(within(box).getByRole("textbox")).toBeVisible());
  return box;
}

/**
 * Over the running app, what waits shows in the box with its action where Send stands.
 */
export const AppScreenWaiting: Story = {
  args: { ...ScreenWaiting.args, ...AppBuilt.args },
  play: async ({ canvasElement }) => {
    const box = await boxOpen(canvasElement);
    await expect(
      box.querySelector('[data-slot="composer-panel"]'),
    ).not.toHaveAttribute("hidden");
  },
};

export const AppApprovalWaiting: Story = {
  args: { ...ApprovalWaiting.args, ...AppBuilt.args },
  play: async ({ canvasElement }) => {
    await boxOpen(canvasElement);
  },
};

export const AppStepGoAhead: Story = {
  args: { ...StepGoAhead.args, ...AppBuilt.args },
};

/** Work running over the app: the status above the box says what is happening, with Stop in it. */
export const AppWorking: Story = {
  args: {
    ...AppBuilt.args,
    chat: <RoomThread {...thread.args} />,
    dock: {
      ...composer,
      working: true,
      status: { state: "working", label: "Building the app" },
    },
  },
};

/** The app is up with nothing waiting: the status above the box says so behind a breathing ring. */
export const AppLive: Story = {
  args: {
    ...AppBuilt.args,
    dock: {
      ...composer,
      status: {
        state: "running",
        label: wording.promptBox.status.appRunning,
      },
    },
  },
  play: async ({ canvasElement }) => {
    const box = await boxOpen(canvasElement);
    await waitFor(() =>
      expect(box.querySelector('[data-slot="bloom-ring"]')).not.toBeNull(),
    );
  },
};

export const AppLiveDark: Story = {
  ...AppLive,
  globals: { mode: "dark" },
};

/** Clicking the app leaves the box open. */
export const AppBoxStaysOpen: Story = {
  args: { ...ApprovalWaiting.args, ...AppBuilt.args },
  play: async ({ canvasElement }) => {
    const box = await boxOpen(canvasElement);
    const app = canvasElement.querySelector<HTMLElement>(
      '[data-slot="room-project"] [data-slot="live-app"]',
    );
    if (app === null) throw new Error("No app in the project view");
    await userEvent.click(app);
    await expect(within(box).getByRole("textbox")).toBeVisible();
    await expect(
      box.querySelector('[data-slot="composer-panel"]'),
    ).not.toHaveAttribute("hidden");
  },
};

export const AppScreenWaitingDark: Story = {
  ...AppScreenWaiting,
  globals: { mode: "dark" },
};

// A written document's page as the open project view shows it, in one of the page's own states.
const pageOf = (args: Partial<WrittenDocumentViewProps>) =>
  paneOf({
    writtenDocument: () => (
      <WrittenDocumentView {...writtenDocument.args} {...args} />
    ),
  });

/** An older version read from the page's menu, with the note that the plan names the newest. */
export const DocumentPageOlderVersion: Story = {
  args: { ...ProjectOpen.args, ...pageOf({ ...olderVersion.args }) },
};

/** The page set against the version before it, its changes tracked inline. */
export const DocumentPageComparing: Story = {
  args: { ...ProjectOpen.args, ...pageOf({ ...comparingVersions.args }) },
};

/** The document is still being read: the open view's one loading line, with no page yet. */
export const DocumentPageLoading: Story = {
  args: { ...ProjectOpen.args, ...paneOf(loadingDocument.args) },
};

/** The document could not be read: the open view's error line with Try again, with no page. */
export const DocumentPageFailed: Story = {
  args: { ...ProjectOpen.args, ...paneOf(failedDocument.args) },
};

/** At phone width the contents give way and the page takes the view's width. */
export const DocumentPageNarrow: Story = {
  args: {
    ...ProjectOpen.args,
    sidebar: { ...withDocuments.sidebar, open: false, drawer: true },
  },
  globals: { viewport: { value: "mobile1" } },
  decorators: [
    (Story) => (
      <div style={{ width: 375, height: "100vh", margin: "0 auto" }}>
        <Story />
      </div>
    ),
  ],
};

export const DocumentPageNarrowDark: Story = {
  ...DocumentPageNarrow,
  globals: { ...DocumentPageNarrow.globals, mode: "dark" },
};

// The person's comments on the brief: two on passages the page shows, one on a passage a later
// version rewrote.
const briefComments: NonNullable<WrittenDocumentViewProps["comments"]> = {
  drafts: [
    {
      id: "texts",
      quote: "Counter staff who answer the phone mid-shift",
      occurrence: 0,
      comment:
        "Some regulars text their order to the counter. Count texts too?",
    },
    {
      id: "allergy",
      quote: "Flag allergies and dietary needs",
      occurrence: 0,
      comment: "Should the cake label show the allergy as well?",
    },
    {
      id: "rewritten",
      quote: "Small bakeries take cake orders by phone and lose some of them.",
      occurrence: 0,
      comment: "Is losing orders the real problem, or forgetting them?",
    },
  ],
  onSave: fn(),
  onDelete: fn(),
};

const commentsDock = {
  ...composer,
  comments: 3,
  onSendComments: fn(),
  onShowComments: fn(),
  onRemoveComments: fn(),
  commentsBlocked: null,
  commentsSending: false,
};

/** Comments wait to be sent: the box counts them in its typing row, and the count opens their page. */
export const CommentsWaiting: Story = {
  args: { ...withDocuments, dock: commentsDock },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement);
    const token = canvas.getByRole("button", {
      name: wording.promptBox.showComments(3),
    });
    await expect(token).toHaveTextContent(wording.promptBox.comments(3));
    await userEvent.click(token);
    if (args.dock.kind === "composer")
      await expect(args.dock.onShowComments).toHaveBeenCalledOnce();
  },
};

/** Comments on the page: each card level with its passage, one whose passage changed at the top. */
export const CommentsOnPage: Story = {
  args: {
    ...ProjectOpen.args,
    ...pageOf({ comments: briefComments }),
    dock: commentsDock,
  },
};

export const CommentsOnPageDark: Story = {
  ...CommentsOnPage,
  globals: { mode: "dark" },
};

/** Selecting a passage opens a card to write about it, the passage marked while it is written. */
export const CommentWriting: Story = {
  args: { ...CommentsOnPage.args },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const passage = await canvas.findByText(/^Every order is in one list/);
    const range = document.createRange();
    range.selectNodeContents(passage);
    const selection = window.getSelection();
    selection?.removeAllRanges();
    selection?.addRange(range);
    passage.dispatchEvent(new MouseEvent("mouseup", { bubbles: true }));
    // Where the page has no margin to spare, the card opens over it, outside the canvas.
    await waitFor(() =>
      expect(
        canvasElement.ownerDocument.querySelector(
          '[data-slot="comment-card"][data-state="writing"]',
        ),
      ).not.toBeNull(),
    );
  },
};

export const CommentWritingDark: Story = {
  ...CommentWriting,
  globals: { mode: "dark" },
};

/**
 * A press anywhere else, with nothing written, puts the card away and lets the passage go; with
 * words written, the card stays.
 */
export const CommentPutAway: Story = {
  args: { ...CommentsOnPage.args },
  play: async (context) => {
    await CommentWriting.play?.(context);
    const { canvasElement } = context;
    const writing = () =>
      canvasElement.ownerDocument.querySelector<HTMLElement>(
        '[data-slot="comment-card"][data-state="writing"]',
      );
    const heading = await within(canvasElement).findByRole("heading", {
      name: "A good Saturday",
    });
    await userEvent.click(heading);
    await waitFor(() => expect(writing()).toBeNull());

    await CommentWriting.play?.(context);
    const field = within(writing() ?? canvasElement).getByRole("textbox");
    await userEvent.type(field, "Say how many orders");
    await userEvent.click(heading);
    await expect(writing()).not.toBeNull();
  },
};

/** While the coordinator's question is open, the comments wait and the box says what comes first. */
export const CommentsWaitOnQuestion: Story = {
  args: {
    ...QuestionsOpen.args,
    dock: {
      ...commentsDock,
      placeholder: wording.questions.composerPlaceholder,
      commentsBlocked: wording.promptBox.commentsAfterQuestion,
    },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvasElement.querySelector('[data-slot="prompt-input-submit"]'),
    ).toHaveAttribute("aria-disabled", "true");
    // The room and the box's panel fade in as they open.
    await waitFor(() =>
      expect(
        canvas.getByText(wording.promptBox.commentsAfterQuestion),
      ).toBeVisible(),
    );
  },
};

/** While an approval is open, the comments wait until it is decided. */
export const CommentsWaitOnApproval: Story = {
  args: {
    ...ApprovalWaiting.args,
    dock: {
      ...commentsDock,
      placeholder: wording.approval.composerPlaceholder,
      commentsBlocked: wording.promptBox.commentsAfterApproval,
    },
  },
};

export const CommentsWaitOnApprovalDark: Story = {
  ...CommentsWaitOnApproval,
  globals: { mode: "dark" },
};

/** The comments on their way, the half-typed message left in the box. */
export const CommentsSending: Story = {
  args: {
    ...withDocuments,
    dock: {
      ...commentsDock,
      text: "Also take orders by",
      commentsSending: true,
    },
  },
};

/** Sending failed: the comments are all still there, and the count sends them again. */
export const CommentsSendFailed: Story = {
  args: {
    ...withDocuments,
    dock: {
      ...commentsDock,
      sendFault: "That message was not sent.",
    },
  },
};

/** On a narrow room the count stays in the typing row. */
export const CommentsWaitingNarrow: Story = {
  args: { ...CommentsWaiting.args },
  ...narrow,
};

export const CommentsWaitingNarrowDark: Story = {
  ...CommentsWaitingNarrow,
  globals: { mode: "dark" },
};

/** At phone width the passages keep their underlines and open their cards from them. */
export const CommentsOnPageNarrow: Story = {
  ...DocumentPageNarrow,
  args: { ...CommentsOnPage.args },
};

export const CommentsOnPageNarrowDark: Story = {
  ...CommentsOnPageNarrow,
  globals: { ...DocumentPageNarrow.globals, mode: "dark" },
};

/** An archived project's conversation is closed in the room until the project is restored. */
export const ArchivedConversationClosed: Story = {
  args: {
    ...Archived.args,
    conversation: {
      ...conversation,
      thread: { ...thread.args, turns: [] },
      empty: "archived",
    },
  },
};
