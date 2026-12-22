import type { Meta, StoryObj } from "@storybook/react-vite";
import {
  IMPORTED_PROJECT_LEAD,
  attachedNote,
  BUILDER_NOTE_LEAD,
  type PromptQuestion,
} from "@corbits-builder/schemas/conversation";
import { fn } from "storybook/test";
import { RoomThread } from "./transcript.tsx";
import type { TranscriptTurn } from "./visible-chat.ts";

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
      id: "audience",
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
    documents: [{ id: "problem_brief", title: "Problem brief" }],
    onOpenDocument: fn(),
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

export const Sending: Story = {
  args: {
    turns: [
      ...opening,
      {
        role: "person",
        text: "Can you start on the plan?",
        at: 4,
        sending: true,
      },
    ],
  },
};

export const QuestionAnswered: Story = {
  args: {
    questions: [
      {
        seq: 4,
        at: "2026-10-30T12:00:04.000Z",
        questionId: "question-1",
        asked,
        status: "answered",
        answer: { answers: { audience: ["The owner (Recommended)"] } },
      },
    ],
  },
};

export const QuestionClosed: Story = {
  args: {
    questions: [
      {
        seq: 4,
        at: "2026-10-30T12:00:04.000Z",
        questionId: "question-1",
        asked,
        status: "withdrawn",
      },
    ],
  },
};

export const BuilderNote: Story = {
  args: {
    turns: [
      ...opening,
      {
        role: "person",
        text: `${BUILDER_NOTE_LEAD}The writer stopped before finishing.\n\nWriting the constraints failed before finishing, so no result is coming from it.`,
        at: 4,
      },
    ],
  },
};

export const ImportedProject: Story = {
  args: {
    turns: [
      {
        role: "person",
        text: IMPORTED_PROJECT_LEAD,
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

/** A folder's own project file, imported with the person's first message. */
export const ImportedFolder: Story = {
  args: {
    turns: [
      {
        role: "person",
        text: `${IMPORTED_PROJECT_LEAD}\n${attachedNote([".inputs/attached/prices.csv"])}\n\nAdd a page for wholesale orders.`,
        at: 1,
      },
      {
        role: "assistant",
        text: "The **Problem brief** covers counter orders only, so I'll add wholesale to it first.",
        at: 2,
      },
    ],
  },
};
