import type { Decorator, Meta, StoryObj } from "@storybook/react-vite";
import type { PromptQuestion } from "@corbits-builder/schemas/conversation";
import { useState, type ReactNode } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { wording } from "../../../config.ts";
import { composer } from "../prompt/prompt-box.fixtures.ts";
import { RoomDockView } from "../prompt/prompt-box.view.tsx";
import { QuestionsCard } from "./questions-card.tsx";

const ask: PromptQuestion["asked"] = {
  questions: [
    {
      id: "audience",
      header: "Audience",
      question: "Who is it for?",
      options: [
        {
          label: "Bakery owners (Recommended)",
          description: "They take the orders and plan the day's baking.",
        },
        {
          label: "Counter staff",
          description: "They serve customers at the counter.",
        },
      ],
      multiple: false,
      custom: false,
    },
    {
      id: "first_version",
      header: "First version",
      question: "What must the first version do?",
      options: [
        { label: "Take orders", description: "" },
        { label: "List the day's orders", description: "" },
        { label: "Remind customers", description: "" },
      ],
      multiple: true,
      custom: true,
    },
  ],
};

const signalName = "call-1";

const meta = {
  title: "Screens/Workspace/QuestionsCard",
  component: QuestionsCard,
  args: {
    question: { at: 0, signalName, asked: ask, status: "open" },
    disabled: false,
    onAnswer: fn(() => Promise.resolve(true)),
  },
  decorators: [
    (Story) => (
      <div style={{ maxWidth: 640 }}>
        <Story />
      </div>
    ),
  ],
  beforeEach: () => sessionStorage.removeItem(`unsent:questions:${signalName}`),
} satisfies Meta<typeof QuestionsCard>;

export default meta;
type Story = StoryObj<typeof meta>;

function PromptBox({ children }: { children: ReactNode }) {
  const [text, setText] = useState("");
  return (
    <RoomDockView
      waiting={children}
      dock={{
        ...composer,
        placeholder: wording.questions.composerPlaceholder,
        text,
        onTextChange: setText,
        onSend: () => setText(""),
      }}
    />
  );
}

const inPromptBox: Decorator = (Story) => (
  <PromptBox>
    <Story />
  </PromptBox>
);

export const Open: Story = { decorators: [inPromptBox] };

export const OneQuestion: Story = {
  decorators: [inPromptBox],
  args: {
    question: {
      at: 0,
      signalName,
      asked: { questions: [ask.questions[1]!] },
      status: "open",
    },
  },
};

export const TypedAnswer: Story = {
  decorators: [inPromptBox],
  args: {
    question: {
      at: 0,
      signalName,
      asked: {
        questions: [
          {
            id: "name",
            header: "Name",
            question: "What should the app be called?",
            options: [],
            multiple: false,
            custom: true,
          },
        ],
      },
      status: "open",
    },
  },
};

export const LaterQuestion: Story = {
  decorators: [inPromptBox],
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getAllByRole("radio")[0]!);
    await userEvent.click(
      canvas.getByRole("button", { name: wording.questions.next }),
    );
    await expect(canvas.getByRole("textbox")).toHaveAttribute(
      "placeholder",
      wording.questions.typed,
    );
  },
};

export const Disabled: Story = {
  decorators: [inPromptBox],
  args: { disabled: true },
};

export const Answered: Story = {
  args: {
    question: {
      at: 0,
      signalName,
      asked: ask,
      status: "answered",
      answer: {
        answers: {
          audience: ["Bakery owners (Recommended)"],
          first_version: ["Take orders", "List the day's orders"],
        },
      },
    },
  },
};

export const AnsweredInChat: Story = {
  args: {
    question: {
      at: 0,
      signalName,
      asked: ask,
      status: "answered",
      answer: { reply: "Actually, let's build a game." },
    },
  },
};

export const Closed: Story = {
  args: { question: { at: 0, signalName, asked: ask, status: "closed" } },
};
