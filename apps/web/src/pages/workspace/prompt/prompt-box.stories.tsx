import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { expect, fn, userEvent, within } from "storybook/test";
import { wording } from "../../../config.ts";
import { QuestionsCard, ScreenAsk } from "../screens/questions-card.tsx";
import { ApprovalCard, ScreenCard } from "./box-cards.tsx";
import {
  composer,
  question,
  working,
  type ComposerDock,
} from "./prompt-box.fixtures.ts";
import type { RoomDock } from "./prompt-box.types.ts";
import { RoomDockView } from "./prompt-box.view.tsx";

type WaitingKind = "question" | "ask" | "screen" | "approval";

type Args = {
  dock: RoomDock;
  waiting?: WaitingKind;
  width?: number;
};

const onApproveBrief = fn();
const onOpenBrief = fn();

const waits: Record<WaitingKind, () => ReactNode> = {
  question: () => (
    <QuestionsCard
      question={question}
      disabled={false}
      onAnswer={fn(() => Promise.resolve(true))}
    />
  ),
  ask: () => (
    <ScreenAsk
      ask={{
        topic: "",
        question: "Do these settings feel right?",
        options: [],
        chosen: undefined,
        disabled: false,
        onPick: fn(),
      }}
      onSend={fn()}
    />
  ),
  screen: () => <ScreenCard title="Approve documents" onOpen={fn()} />,
  approval: () => (
    <ApprovalCard
      approval={{
        artifactId: "artifact-brief",
        kind: "problem_brief",
        title: "Problem brief",
        version: 2,
        gated: true,
        summary:
          "- **Shared order board**: replaces paper phone-order slips for counter staff and bakers.\n- **First version**: covers order intake, pickup times, and bake status.",
      }}
      approving={false}
      onApprove={onApproveBrief}
      onOpen={onOpenBrief}
    />
  ),
};

const progressKey = `unsent:questions:${question.questionId}`;

const meta = {
  title: "Screens/Workspace/Prompt box",
  component: Box,
  args: { dock: composer },
  beforeEach: () => sessionStorage.removeItem(progressKey),
} satisfies Meta<typeof Box>;

export default meta;
type Story = StoryObj<typeof meta>;

const typed = "Make the summary shorter and say who it is for";

const asking = {
  dock: { ...composer, placeholder: wording.questions.composerPlaceholder },
  waiting: "question",
} satisfies Args;

const commenting = {
  ...composer,
  comments: 3,
  onSendComments: fn(),
  onShowComments: fn(),
  onRemoveComments: fn(),
} satisfies ComposerDock;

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

const offering = {
  ...working,
  notificationOffer: {
    place: "browser",
    whenDone: true,
    onAccept: fn(),
    onDecline: fn(),
  },
} satisfies ComposerDock;

/** While it works, Builder offers once to tell the person when it needs them. */
export const NotificationOffer: Story = {
  args: { dock: offering },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    const { browser, decline } = wording.promptBox.notificationOffer;
    await userEvent.click(canvas.getByRole("button", { name: browser.accept }));
    await expect(offering.notificationOffer.onAccept).toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: decline }));
    await expect(offering.notificationOffer.onDecline).toHaveBeenCalled();
  },
};

/** The Mac app notifies already, so it says so and asks only to allow it now. */
export const NotificationOfferOnMac: Story = {
  args: {
    dock: {
      ...offering,
      notificationOffer: { ...offering.notificationOffer, place: "mac" },
    },
  },
  play: async ({ canvasElement }) => {
    const { mac } = wording.promptBox.notificationOffer;
    await expect(
      within(canvasElement).getByText(mac.words(true)),
    ).toBeVisible();
  },
};

export const NotificationOfferNarrow: Story = {
  args: { dock: offering, width: 360 },
};

/** What waits on the person comes first. */
export const NoOfferBesideQuestion: Story = {
  args: { ...asking, dock: offering },
  play: async ({ canvasElement }) => {
    await expect(
      canvasElement.querySelector('[data-slot="notification-offer"]'),
    ).toBeNull();
  },
};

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

export const Question: Story = { args: asking };

export const QuestionWhileWorking: Story = {
  args: {
    ...asking,
    dock: { ...working, placeholder: asking.dock.placeholder },
  },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("radio", { name: /Cakes for collection/ }),
    );
    const actionsSlot = canvasElement.querySelector<HTMLElement>(
      '[data-slot="composer-actions"]',
    );
    await expect(actionsSlot).toBeVisible();
    await expect(
      canvasElement.querySelector('[data-slot="prompt-input-submit"]'),
    ).not.toBeVisible();
    await userEvent.click(
      within(actionsSlot!).getByRole("button", {
        name: wording.questions.next,
      }),
    );
    await expect(
      canvas.getByRole("heading", { name: "Where will people order from?" }),
    ).toBeVisible();
    await expect(working.onStop).not.toHaveBeenCalled();
  },
};

export const QuestionOwnAnswer: Story = {
  args: {
    ...asking,
    dock: { ...asking.dock, text: "Mostly home bakers selling at markets" },
  },
};

export const QuestionWithoutTopic: Story = { args: { waiting: "ask" } };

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

export const ApprovalWaiting: Story = {
  args: { waiting: "approval" },
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvas.getByText(/replaces paper phone-order slips/i),
    ).toBeVisible();
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.promptBox.waiting.openScreen,
      }),
    );
    await expect(onOpenBrief).toHaveBeenCalled();
    const actionsSlot = canvasElement.querySelector<HTMLElement>(
      '[data-slot="composer-actions"]',
    );
    await expect(actionsSlot).not.toBeNull();
    const approveButton = within(actionsSlot!).getByRole("button", {
      name: "Approve Problem brief",
    });
    await userEvent.click(approveButton);
    await expect(onApproveBrief).toHaveBeenCalled();
  },
};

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

const manyLines =
  "Make the summary shorter and say who it is for, and keep each comment's point.\nThen add a section on how the counter staff take a phone order today, what they write down, where the paper goes, and what happens on a busy Saturday when two people call at once.\nKeep the tone plain.";

export const MultiLineText: Story = {
  args: { dock: { ...composer, text: manyLines } },
};

/** The comments ride the first line: the words go on after the chip and wrap back under it. */
export const CommentsWithLongText: Story = {
  args: { dock: { ...commenting, text: manyLines } },
  play: async ({ canvasElement }) => {
    const editor = canvasElement.querySelector<HTMLElement>(
      '[data-slot="composer-editor"]',
    );
    await expect(editor).not.toBeNull();
    const chip = within(editor!).getByRole("button", {
      name: wording.promptBox.showComments(3),
    });
    const words = within(editor!).getByText(manyLines.split("\n")[0]!);
    // The words start on the chip's line, and the next line goes back under it.
    const chipBox = chip.getBoundingClientRect();
    const lineBoxes = Array.from(words.getClientRects());
    const first = lineBoxes[0]!;
    const next = lineBoxes.find((box) => box.top > first.bottom - 1);
    await expect(first.left).toBeGreaterThan(chipBox.right);
    await expect(Math.abs(first.top - chipBox.top)).toBeLessThan(4);
    await expect(next?.left).toBeLessThanOrEqual(chipBox.left + 1);
    // Backspace at the start of the words takes the chip away, as its own remove button does.
    await userEvent.click(words);
    const range = document.createRange();
    range.setStart(words.firstChild!, 0);
    range.collapse(true);
    document.getSelection()?.removeAllRanges();
    document.getSelection()?.addRange(range);
    await userEvent.keyboard("{Backspace}");
    await expect(commenting.onRemoveComments).toHaveBeenCalled();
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

/** A folder project whose folder the server cannot find: read-only until it is back. */
export const FolderMissing: Story = {
  args: {
    dock: {
      kind: "folder_missing",
      path: "/Users/ada/src/shop",
      retrying: false,
      onRetry: fn(),
    },
  },
};

export const DarkWorking: Story = {
  args: { dock: working },
  globals: { mode: "dark" },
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
