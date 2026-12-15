import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  HUB_NOTE_LEAD,
  type PromptQuestion,
} from "@corbits-builder/schemas/conversation";
import { fn } from "storybook/test";
import { RoomThread } from "./transcript.tsx";
import type { TranscriptTurn } from "./visible-chat.ts";
import { ACTIVITY_SHOWN, IMPORTED_PROJECT_LEAD } from "../../../config.ts";
import workUnit from "./work-unit-step.stories.tsx";
import type { WorkUnit } from "./work-unit.ts";

const BRIEF = { id: "problem_brief", title: "Problem brief" };

const opening: readonly TranscriptTurn[] = [
  {
    role: "person",
    text: "I run a small bakery and we lose cake orders taken by phone.",
    at: 1,
  },
  {
    role: "assistant",
    text: "That's worth fixing. I drafted the **Problem brief** from what you said. What should a good Saturday look like once this works?",
    at: 2,
  },
  {
    role: "person",
    text: "Every order in one list, and nobody calls back to ask.",
    at: 3,
  },
];

const asked: PromptQuestion["asked"] = {
  questions: [
    {
      id: "5d0c1b8e-2a47-4f3e-8b19-6e7d2c4a9f10",
      header: "Audience",
      question: "Who uses it first?",
      options: [
        { label: "The owner (Recommended)", description: "" },
        { label: "Counter staff", description: "" },
      ],
      multiple: false,
      custom: true,
    },
  ],
};

const meta = {
  title: "Screens/Workspace/Conversation",
  component: RoomThread,
  args: {
    turns: opening,
    documents: [BRIEF],
    onOpenDocument: fn(),
    standing: () => workUnit.args,
  },
  parameters: { layout: "fullscreen" },
  decorators: [
    (Story) => (
      <div
        style={{ height: "100vh", display: "flex", flexDirection: "column" }}
      >
        <Story />
      </div>
    ),
  ],
} satisfies Meta<typeof RoomThread>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Empty: Story = { args: { turns: [] } };

/** A document named in the conversation opens it in the reading pane. */
export const Conversation: Story = {};

export const Thinking: Story = {
  args: {
    turns: [
      ...opening,
      { role: "person", text: "Can you start on the plan?", at: 4 },
    ],
    thinking: true,
  },
};

const lookUp = (id: string) => ({
  kind: "tool-trace" as const,
  toolCallId: id,
  name: "discover",
  status: "output-available" as const,
  input: {},
});

const handOff = {
  kind: "tool-trace" as const,
  toolCallId: "call-writer",
  name: "execute",
  status: "output-available" as const,
  input: {
    plugin: "writer",
    action: "write",
    input: { kind: "constraints", instruction: "Write the limits." },
  },
};

/**
 * The coordinator at work with a writer started: its own steps, the writer's row, the writer's own
 * steps inside that row and the thinking line, each switched by its own control.
 */
export const AgentActivity: Story = {
  args: {
    turns: [
      ...opening,
      { role: "person", text: "Can you start on the plan?", at: 4 },
      {
        role: "assistant",
        text: "",
        at: 5,
        streaming: true,
        parts: [
          lookUp("call-look-1"),
          lookUp("call-look-2"),
          lookUp("call-look-3"),
          {
            kind: "tool-trace",
            toolCallId: "call-plan",
            name: "plan",
            status: "output-available",
            input: { operation: "set" },
          },
          handOff,
        ],
      },
    ],
    thinking: true,
    shows: ACTIVITY_SHOWN,
    standing: () => ({
      unitKey: "call-writer",
      status: {
        state: "working",
        since: new Date(Date.now() - 95_000).toISOString(),
      },
      label: "Writing the constraints",
      steps: [
        {
          kind: "tool-trace",
          toolCallId: "call-read",
          name: "Reading the problem brief",
          status: "output-available",
        },
        {
          kind: "tool-trace",
          toolCallId: "call-write",
          name: "Writing the constraints",
          status: "running",
        },
      ],
      preview: { kind: "waiting" },
      instruction: undefined,
      report: undefined,
      document: undefined,
      onOpenDocument: fn(),
      watch: undefined,
      stop: undefined,
      run: workUnit.args.run,
    }),
  },
};

const looksReply =
  "I've started the order screen and a design for it (Friendly). I'll bring the design to you as soon as it's ready.";

const handOffTo = (toolCallId: string, plugin: string, action: string) => ({
  ...handOff,
  toolCallId,
  input: { plugin, action, input: { instruction: "Today's orders page." } },
});

/** Two pieces of work at once: one list under the reply, each a title over one line of where it stands. The running app can be watched; the designer's mockup offers nothing to open until it is filed. */
export const WorkInProgress: Story = {
  args: {
    turns: [
      ...opening,
      {
        role: "person",
        text: "Add a page where staff can see today's orders and mark them done. And show me a design for it.",
        at: 4,
      },
      {
        role: "assistant",
        text: looksReply,
        at: 5,
        parts: [
          { kind: "text", text: looksReply },
          handOffTo("call-coder", "coder", "build"),
          handOffTo("call-designer", "designer", "mockup"),
        ],
      },
    ],
    shows: ACTIVITY_SHOWN,
    // Optional, as the meta's default takes no unit.
    standing: (unit?: WorkUnit) =>
      unit?.key === "call-coder"
        ? {
            ...workUnit.args,
            unitKey: unit.key,
            status: { state: "approval", asked: "two packages" },
            label: "Building the order screen",
            steps: [],
            preview: undefined,
          }
        : {
            ...workUnit.args,
            unitKey: "call-designer",
            status: {
              state: "working",
              since: new Date(Date.now() - 190_000).toISOString(),
            },
            label: "Making the design",
            steps: [],
            preview: {
              kind: "thinking",
              text: "Friendly: checking every screen at phone and computer sizes",
            },
            watch: undefined,
            stop: { ask: "Stop the designer?", confirm: fn() },
          },
  },
};

/** A writer that has filed its document: the row's document card, instructions and report to switch. */
export const FinishedSpecialist: Story = {
  args: {
    turns: [
      ...opening,
      { role: "person", text: "Can you start on the plan?", at: 4 },
      {
        role: "assistant",
        text: "The constraints are ready for you to read.",
        at: 5,
        parts: [
          handOff,
          { kind: "text", text: "The constraints are ready for you to read." },
        ],
      },
    ],
    shows: ACTIVITY_SHOWN,
    standing: () => ({
      unitKey: "call-writer",
      status: {
        state: "ready",
        title: "Constraints",
        version: 1,
        kind: "constraints",
      },
      label: "Wrote the constraints",
      steps: [
        {
          kind: "tool-trace",
          toolCallId: "call-read",
          name: "Reading the problem brief",
          status: "output-available",
        },
        {
          kind: "tool-trace",
          toolCallId: "call-write",
          name: "Writing the constraints",
          status: "output-available",
        },
      ],
      preview: undefined,
      instruction:
        "Write the limits for the order list. Assume one counter tablet and no customer accounts.",
      report:
        "Filed the **constraints**: one counter tablet, no customer accounts.",
      document: {
        kind: "constraints",
        title: "Constraints",
        version: 1,
        summary:
          "- **One counter tablet** takes every order.\n- No customer accounts.",
        onOpen: fn(),
      },
      onOpenDocument: fn(),
      watch: undefined,
      stop: undefined,
      run: workUnit.args.run,
    }),
  },
};

export const Streaming: Story = {
  args: {
    turns: [
      ...opening,
      {
        role: "assistant",
        text: "Starting on the plan. First I'll list what",
        at: 4,
        streaming: true,
      },
    ],
  },
};

/** A decision stays in the conversation once made; one still open waits in the prompt box. */
export const ApprovalDecided: Story = {
  args: {
    approvals: [
      {
        approvalId: "approval-1",
        toolName: "run_shell",
        subject: "bun run build",
        outcome: { status: "approved", scope: "once" },
      },
    ],
  },
};

/** An answered question stays in the conversation; the open one waits in the prompt box. */
export const QuestionAnswered: Story = {
  args: {
    questions: [
      {
        at: 4,
        signalName: "signal:question-1",
        asked,
        status: "answered",
        answer: {
          answers: {
            "5d0c1b8e-2a47-4f3e-8b19-6e7d2c4a9f10": ["The owner (Recommended)"],
          },
        },
      },
    ],
  },
};

/** Specialists' mail from their own threads folds in between the turns. */
export const SpecialistUpdates: Story = {
  args: {
    updates: [
      {
        sender: "Writer",
        text: "Filed the problem brief, version 2.",
        at: 2.5,
      },
      { sender: "Designer", text: "The design is ready.", at: 2.6 },
    ],
  },
};

const call = (
  toolCallId: string,
  name: string,
  input: unknown,
  status: "pending" | "running" | "output-available" = "output-available",
) => ({ kind: "tool-trace" as const, toolCallId, name, status, input });

/**
 * The coordinator's run opened, each step open onto what came of it in words: a read's length, a
 * search's matches, a filed document unchanged, the deck's checks, the app not running, a step it
 * was asked to write again, and the project's own checks run once and going again with one call
 * queued behind.
 */
export const StepResults: Story = {
  args: {
    turns: [
      ...opening,
      { role: "person", text: "Is the order list ready to show?", at: 4 },
      {
        role: "assistant",
        text: "",
        at: 5,
        streaming: true,
        parts: [
          call("call-earlier", "read_file", { path: "tool-output:call-grep" }),
          call("call-grep", "grep", { pattern: "collectAt" }),
          call("call-find", "search_files", { pattern: "orders" }),
          call("call-none", "grep", { pattern: "deliveryFee" }),
          call("call-list", "read_artifact", {}),
          call("call-file", "write_artifact", { kind: "problem_brief" }),
          call("call-deck", "write_deck", {}),
          call("call-check-deck", "check_deck", {}),
          call("call-app", "app_status", {}),
          call("call-exec", "exec", {}),
          call("call-checked", "run_shell", { command: "bun run check-app" }),
          call(
            "call-checks",
            "run_shell",
            { command: "bun run check-app" },
            "running",
          ),
          call(
            "call-queued",
            "read_file",
            { path: "src/orders.ts" },
            "pending",
          ),
        ],
      },
    ],
    shows: { ...ACTIVITY_SHOWN, coordinatorSteps: true },
    results: new Map([
      [
        "call-earlier",
        { isError: false, content: "src/orders.ts:12: collectAt" },
      ],
      [
        "call-grep",
        { isError: false, content: "src/orders.ts:12:  collectAt: Date;" },
      ],
      ["call-find", { isError: false, content: "src/orders.ts" }],
      ["call-none", { isError: false, content: "no matches for deliveryFee" }],
      [
        "call-list",
        { isError: false, content: JSON.stringify({ artifacts: [{}] }) },
      ],
      ["call-file", { isError: false, content: "unchanged: problem_brief" }],
      [
        "call-deck",
        { isError: false, content: JSON.stringify({ slideCount: 1 }) },
      ],
      [
        "call-check-deck",
        {
          isError: false,
          content: JSON.stringify({ passed: true, issues: [] }),
        },
      ],
      [
        "call-app",
        {
          isError: false,
          content: JSON.stringify({ url: "", running: false, log: [] }),
        },
      ],
      ["call-exec", { isError: false, content: "" }],
      ["call-checked", { isError: false, content: "✓ typecheck\n✓ test" }],
    ]),
  },
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole("button", { name: /13 steps/ }));
    await userEvent.click(
      canvas.getByRole("button", { name: /earlier steps/ }),
    );
    for (const step of canvas.getAllByRole("button", { expanded: false }))
      await userEvent.click(step);
  },
};

/** A run of one step says so in its header, before it is opened. */
export const OneStep: Story = {
  args: {
    turns: [
      ...opening,
      {
        role: "assistant",
        text: "I've read the brief.",
        at: 4,
        parts: [
          call("call-read", "read_artifact", { name: "problem_brief" }),
          { kind: "text", text: "I've read the brief." },
        ],
      },
    ],
    shows: { ...ACTIVITY_SHOWN, coordinatorSteps: true },
  },
};

/** The hub's note that a specialist ended early, with the recorded reason folded under Details. */
export const SpecialistEnded: Story = {
  args: {
    turns: [
      ...opening,
      {
        role: "person",
        text: `${HUB_NOTE_LEAD}The writer stopped before finishing.\n\nWriting the constraints in run run-7 failed before finishing, so no result is coming from it. Recorded reason (timed-out): the run passed its deadline`,
        at: 4,
      },
    ],
  },
};

/** A project imported from a file opens on a divider in place of the hub's opening message. */
export const ImportedProject: Story = {
  args: {
    turns: [
      {
        role: "person",
        text: `${IMPORTED_PROJECT_LEAD}\n\nFiled: Problem brief v2.`,
        at: 1,
      },
      {
        role: "assistant",
        text: "The import brought the **Problem brief**: phone orders get lost on busy Saturdays. Next I'll draft the requirements.",
        at: 2,
      },
    ],
  },
};
