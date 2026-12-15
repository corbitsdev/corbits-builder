import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { wording } from "../../../config.ts";
import { QuestionsCard } from "../screens/questions-card.tsx";
import { ScreenCard } from "./box-cards.tsx";
import {
  composer,
  question,
  working,
  type ComposerDock,
} from "./prompt-box.fixtures.ts";
import type { RoomDock } from "./prompt-box.types.ts";
import { RoomDockView } from "./prompt-box.view.tsx";

const waits = {
  question: () => (
    <QuestionsCard
      question={question}
      disabled={false}
      onAnswer={fn(() => Promise.resolve(true))}
    />
  ),
  screen: () => <ScreenCard title="Approve documents" onOpen={fn()} />,
} satisfies Record<string, () => ReactNode>;

type Args = {
  dock: RoomDock;
  waiting?: keyof typeof waits;
  width?: number;
};

function Box({ dock, waiting, width = 560 }: Args) {
  const [text, setText] = useState(dock.kind === "composer" ? dock.text : "");
  return (
    <div
      style={{
        width: `min(${String(width)}px, 100%)`,
        margin: "0 auto",
        paddingTop: 64,
      }}
    >
      <RoomDockView
        waiting={waiting === undefined ? undefined : waits[waiting]()}
        dock={
          dock.kind === "composer"
            ? {
                ...dock,
                text,
                onTextChange: (next) => {
                  setText(next);
                  dock.onTextChange(next);
                },
                onSend: () => {
                  dock.onSend();
                  setText("");
                },
              }
            : dock
        }
      />
    </div>
  );
}

const progressKey = `unsent:questions:${question.signalName}`;

const meta = {
  title: "Screens/Workspace/Prompt box",
  component: Box,
  args: { dock: composer },
  beforeEach: () => sessionStorage.removeItem(progressKey),
} satisfies Meta<typeof Box>;

export default meta;
type Story = StoryObj<typeof meta>;

const typed = "Make the summary shorter and say who it is for";

export const Resting: Story = {
  args: {
    dock: {
      ...composer,
      placeholder: "The Brief is waiting for you. Anything to change?",
    },
  },
};

export const Typing: Story = {
  args: { dock: { ...composer, text: typed } },
};

export const Sending: Story = {
  args: {
    dock: {
      ...composer,
      text: typed,
      busy: true,
      disabled: true,
      status: { state: "working", label: wording.promptBox.status.sending },
    },
  },
};

export const Working: Story = { args: { dock: working } };

export const TypingWhileWorking: Story = {
  args: { dock: { ...working, text: "Also add the opening hours" } },
};

export const SuggestedReplies: Story = {
  args: {
    dock: {
      ...composer,
      suggestedReplies: ["Looks good, carry on", "Make it shorter"],
    },
  },
};

export const NeedsProvider: Story = {
  args: { dock: { ...composer, needsProvider: true } },
};

const asking = {
  dock: { ...composer, placeholder: wording.questions.composerPlaceholder },
  waiting: "question",
} satisfies Args;

export const Question: Story = { args: asking };

export const QuestionOwnAnswer: Story = {
  args: {
    ...asking,
    dock: { ...asking.dock, text: "Mostly home bakers selling at markets" },
  },
};

export const ScreenWaiting: Story = { args: { waiting: "screen" } };

export const ScreenWaitingTyping: Story = {
  args: {
    dock: {
      ...composer,
      text: "Make the summary shorter",
      sendLabel: wording.promptBox.waiting.makeChanges,
    },
    waiting: "screen",
  },
};

const commenting = {
  ...composer,
  comments: 3,
  onSendComments: fn(),
  onShowComments: fn(),
  onRemoveComments: fn(),
} satisfies ComposerDock;

export const CommentsWaiting: Story = {
  args: { dock: commenting },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", { name: wording.promptBox.showComments(3) }),
    );
    await expect(commenting.onShowComments).toHaveBeenCalled();
  },
};

export const CommentsWaitOnQuestion: Story = {
  args: {
    ...asking,
    dock: {
      ...commenting,
      placeholder: wording.questions.composerPlaceholder,
      commentsBlocked: wording.promptBox.commentsAfterQuestion,
    },
  },
};

export const LongText: Story = {
  args: {
    dock: {
      ...composer,
      text: "Make the summary shorter and say who it is for. Then add a section on how the counter staff take a phone order today, what they write down, where the paper goes, and what happens on a busy Saturday when two people call at once and the owner is at the oven. Keep the tone plain and the sentences short.",
    },
  },
};

export const AttachRefused: Story = {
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
        fault: wording.attach.fault["oversize_attachment"] ?? null,
      },
    },
  },
};

export const Narrow: Story = { args: { ...asking, width: 360 } };

export const Archived: Story = {
  args: {
    dock: { kind: "archived", restoring: false, fault: null, onRestore: fn() },
  },
};

export const ModelNeeded: Story = {
  args: {
    dock: {
      kind: "modelNeeded",
      message: "Connect a model to keep working on this project.",
      onOpenSettings: fn(),
      onRetry: fn(),
    },
  },
};

export const Starting: Story = { args: { dock: { kind: "starting" } } };

export const StartFailed: Story = {
  args: {
    dock: {
      kind: "startFailed",
      message: "The coordinator did not start.",
      onRetry: fn(),
    },
  },
};

export const DarkWorking: Story = {
  args: { dock: working },
  globals: { mode: "dark" },
};
