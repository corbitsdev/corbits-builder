import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import {
  expect,
  fireEvent,
  fn,
  userEvent,
  waitFor,
  within,
} from "storybook/test";
import {
  usePromptAsk,
  usePromptPlaceholder,
  usePromptSend,
  usePromptToken,
} from "@corbits-builder/plugin-ui/screen-actions";
import { wording } from "../../../config.ts";
import { InBox, useBoxPorts } from "./box-ports.tsx";
import { ScreenCard, StepCard } from "./box-cards.tsx";
import { DocumentDecision } from "../approvals/document-decision.tsx";
import {
  composer,
  question,
  working,
  type ComposerDock,
} from "./prompt-box.fixtures.ts";
import { QuestionsCard } from "../screens/questions-card.tsx";
import { RoomDockView } from "./prompt-box.view.tsx";

/** What waits on the person, one card at a time: the box only frames it. */
const waits = {
  question: () => (
    <QuestionsCard
      question={question}
      disabled={false}
      onAnswer={fn(() => Promise.resolve(true))}
    />
  ),
  // The hub has not yet said whether it took the answers.
  questionSending: () => (
    <QuestionsCard
      question={question}
      disabled={false}
      onAnswer={fn(() => new Promise<boolean>(() => {}))}
    />
  ),
  step: () => <StepCard title="Build the app" busy={false} onGoAhead={fn()} />,
  screen: () => <ScreenCard title="Approve documents" onOpen={fn()} />,
  tool: () => (
    <DocumentDecision
      place="box"
      approval={{
        approvalId: "approval-1",
        toolName: "run_shell",
        subject: "bun run build",
      }}
      onYes={fn()}
      onAlways={fn()}
      onNo={fn()}
    />
  ),
  otherTool: () => (
    <DocumentDecision
      place="box"
      approval={{
        approvalId: "approval-2",
        toolName: "write_file",
        subject: "src/routes/order.tsx",
      }}
      onYes={fn()}
      onAlways={fn()}
      onNo={fn()}
    />
  ),
} satisfies Record<string, () => ReactNode>;

type Args = {
  dock: ComposerDock;
  waiting?: keyof typeof waits;
  width?: number;
  /** The box over the project view, where the conversation is out of sight and the pill says what runs. */
  overProject?: boolean;
  /** A screen over the page has its answer on the way. */
  screenSending?: boolean;
  /** The design the screen over the page names in its chip. */
  design?: string;
};

// Holds the words being typed, so a story can be typed into; the box sits at the foot of the
// space it is given, as it does under the page.
function Box({ dock, waiting, width = 560, overProject = false }: Args) {
  const [text, setText] = useState(dock.text);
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
        chatStart={overProject ? { saysWork: true } : undefined}
        dock={{
          ...dock,
          text,
          onTextChange: (next) => {
            setText(next);
            dock.onTextChange(next);
          },
          // A sent message leaves the box, as it does in the room.
          onSend: () => {
            dock.onSend();
            setText("");
          },
        }}
      />
    </div>
  );
}

const progressKey = `unsent:questions:${question.signalName}`;

const meta = {
  title: "Screens/Workspace/Prompt box",
  component: Box,
  args: { dock: composer },
  // The question card keeps its progress for the tab, so each story starts it afresh.
  beforeEach: () => sessionStorage.removeItem(progressKey),
} satisfies Meta<typeof Box>;

export default meta;
type Story = StoryObj<typeof meta>;

const typed = "Make the summary shorter and say who it is for";

/** Nothing typed: Send waits, muted, with the project's next step as the placeholder. */
export const Resting: Story = {
  args: {
    dock: {
      ...composer,
      placeholder: "The Brief is waiting for you. Anything to change?",
    },
  },
};

/** Words typed: Send turns the action blue. The box keeps its plain edge with the cursor in it. */
export const Typing: Story = {
  args: { dock: { ...composer, text: typed } },
  play: async ({ canvasElement }) => {
    within(canvasElement).getByRole("textbox").focus();
  },
};

/**
 * The message is on its way over the project view: the box keeps its words and waits, and the pill
 * says so. Over the conversation the pill stays away, as the conversation's own thinking says it.
 */
export const Sending: Story = {
  args: {
    overProject: true,
    dock: {
      ...composer,
      text: typed,
      busy: true,
      disabled: true,
      status: { state: "working", label: wording.promptBox.status.sending },
    },
  },
  play: async ({ canvas }) => {
    // The pill fades in as it comes.
    await waitFor(() =>
      expect(canvas.getByText(wording.promptBox.status.sending)).toBeVisible(),
    );
  },
};

/** Work runs: Stop, in red, stands where Send was, and the pill above says what is happening. */
export const Working: Story = { args: { dock: working } };

/** Typing while work runs brings Send back; Enter sends as usual. */
export const TypingWhileWorking: Story = {
  args: {
    dock: { ...working, text: "Also add the opening hours" },
  },
};

// A story opens the question partway by seeding the progress the card keeps.
const questionAt =
  (step: number, chosen: readonly string[] = []) =>
  () => {
    sessionStorage.setItem(
      progressKey,
      JSON.stringify({
        step,
        answers: question.asked.questions.map((_, index) => ({
          chosen: index === step ? chosen : [],
          own: "",
        })),
      }),
    );
    return () => sessionStorage.removeItem(progressKey);
  };

const asking = {
  dock: { ...composer, placeholder: wording.questions.composerPlaceholder },
  waiting: "question",
} satisfies Args;

/**
 * The coordinator's question at rest: its options on a rail, the recommendation a tag, nothing
 * picked. Send waits, and the person's own words in the box answer instead.
 */
export const Question: Story = { args: asking };

/** Partway through, still nothing picked: Back stands beside where the question is among them. */
export const QuestionLater: Story = {
  args: asking,
  beforeEach: questionAt(1),
};

/**
 * An option picked: the rail turns the action blue, Continue stands where Send was, and the box
 * asks for details to go with it.
 */
export const QuestionPicked: Story = {
  args: asking,
  beforeEach: questionAt(1, ["Freelancers"]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    // Enter in the empty box goes on, as Continue's tooltip says.
    await userEvent.click(canvas.getByRole("textbox", { name: "Message" }));
    await userEvent.keyboard("{Enter}");
    await waitFor(() =>
      expect(canvas.getByRole("heading")).toHaveTextContent(
        "Where will people order from?",
      ),
    );
  },
};

/**
 * The last question, pick-any, with both picked: each pick marked by its blue rail with no
 * checkboxes, and Continue where Send stands, as on every other question.
 */
export const QuestionPickAny: Story = {
  args: asking,
  beforeEach: questionAt(2, ["Phone", "Desktop browser"]),
};

/**
 * Details typed after a pick: Send, blue, carries them with the pick and moves on, so neither the
 * pick nor the answers before it are lost.
 */
export const QuestionPickedWithDetails: Story = {
  args: {
    ...asking,
    dock: { ...asking.dock, text: "Mostly one-person bakeries" },
  },
  beforeEach: questionAt(1, ["Freelancers"]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(canvas.getByRole("button", { name: /send/i }));
    await waitFor(() =>
      expect(canvas.getByRole("heading")).toHaveTextContent(
        "Where will people order from?",
      ),
    );
    const saved = JSON.parse(sessionStorage.getItem(progressKey) ?? "{}");
    await expect(saved.answers[1]).toEqual({
      chosen: ["Freelancers"],
      own: "",
      details: "Mostly one-person bakeries",
    });
  },
};

/** The person types their own answer instead: Send comes back, blue. */
export const QuestionOwnAnswer: Story = {
  args: {
    ...asking,
    dock: { ...asking.dock, text: "Mostly home bakers selling at markets" },
  },
  beforeEach: questionAt(1),
};

/**
 * A step the person asked to be consulted on: the ask heads the box, and Yes, go ahead stands where
 * Send is.
 */
export const StepGoAhead: Story = {
  args: {
    dock: {
      ...composer,
      placeholder: wording.promptBox.waiting.stepPlaceholder,
    },
    waiting: "step",
  },
};

/** Typing says what to do instead: Send, blue, takes the go-ahead's place. */
export const StepGoAheadTyping: Story = {
  args: {
    dock: { ...composer, text: "Wait until the menu is final" },
    waiting: "step",
  },
};

/**
 * A plugin's screen waits in the plugin space: the box names it, with Open to go to it. Its own
 * forward action reaches the box from the space.
 */
export const ScreenWaiting: Story = { args: { waiting: "screen" } };

/**
 * Typing over a document's approval asks for changes, so Send says so on itself: one blue pill,
 * Make changes before the arrow, with no words beside it.
 */
export const ScreenWaitingTyping: Story = {
  args: {
    dock: {
      ...composer,
      text: "Make the summary shorter",
      sendLabel: wording.promptBox.waiting.makeChanges,
    },
    waiting: "screen",
  },
  play: async ({ canvasElement }) => {
    const send = within(canvasElement).getByRole("button", {
      name: wording.promptBox.waiting.makeChanges,
    });
    await expect(send).toHaveAttribute(
      "data-label",
      wording.promptBox.waiting.makeChanges,
    );
  },
};

/**
 * A tool asks before it runs: what would run in a block beneath the ask, Not yet beside it, and
 * Yes where Send stands.
 */
export const ToolApproval: Story = {
  args: {
    dock: { ...composer, placeholder: wording.approval.composerPlaceholder },
    waiting: "tool",
  },
};

/** Any other tool asks by its name and says plainly what it would touch; only a shell run is a command line. */
export const ToolApprovalOtherTool: Story = {
  args: {
    dock: { ...composer, placeholder: wording.approval.composerPlaceholder },
    waiting: "otherTool",
  },
};

/** Typing says what to do instead: Send, blue, takes Yes's place. */
export const ToolApprovalTyping: Story = {
  args: {
    dock: {
      ...composer,
      placeholder: wording.approval.composerPlaceholder,
      text: "Run the tests first",
    },
    waiting: "tool",
  },
};

/**
 * The words change a document work already started from: one gray line above them says what
 * sending restarts, and Send, blue, still sends at once.
 */
export const ChangingEarlierDocument: Story = {
  args: {
    dock: {
      ...composer,
      text: "Change the audience to freelancers",
      restarts: wording.earlierDocument.restarts("the design"),
    },
  },
};

const commenting = {
  ...composer,
  comments: 3,
  onSendComments: fn(),
  onShowComments: fn(),
  onRemoveComments: fn(),
} satisfies ComposerDock;

const submit = (canvasElement: HTMLElement) => {
  const button = canvasElement.querySelector<HTMLElement>(
    '[data-slot="prompt-input-submit"]',
  );
  if (button === null) throw new Error("No Send in the box");
  return button;
};

/**
 * Comments wait in the row as a token: the count opens the page they are on, the cross removes
 * them, and Send in the empty box sends them as one message.
 */
export const CommentsWaiting: Story = {
  args: { dock: commenting },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.promptBox.showComments(3),
      }),
    );
    await expect(args.dock.onShowComments).toHaveBeenCalledOnce();
    await expect(args.dock.onSendComments).not.toHaveBeenCalled();
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.promptBox.removeComments(3),
      }),
    );
    await expect(args.dock.onRemoveComments).toHaveBeenCalledOnce();
    await userEvent.click(submit(canvasElement));
    await expect(args.dock.onSendComments).toHaveBeenCalledWith();
  },
};

/** Words typed beside the comments: Send sends them together, the words after the comments. */
export const CommentsWithWords: Story = {
  args: { dock: { ...commenting, text: typed } },
  play: async ({ args, canvasElement }) => {
    await userEvent.click(submit(canvasElement));
    await expect(args.dock.onSendComments).toHaveBeenCalledWith(typed);
  },
};

/**
 * A question is open, so a message now would answer it: Send leaves the comments alone, and a
 * line under the card says what to do first. The token still opens their page.
 */
export const CommentsWaitOnQuestion: Story = {
  args: {
    ...asking,
    dock: {
      ...commenting,
      placeholder: wording.questions.composerPlaceholder,
      commentsBlocked: wording.promptBox.commentsAfterQuestion,
    },
  },
  play: async ({ args, canvasElement }) => {
    const canvas = within(canvasElement);
    await expect(
      canvasElement.querySelector('[data-slot="comments-blocked"]'),
    ).toHaveTextContent(wording.promptBox.commentsAfterQuestion);
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.promptBox.showComments(3),
      }),
    );
    await expect(args.dock.onShowComments).toHaveBeenCalledOnce();
    await expect(args.dock.onSendComments).not.toHaveBeenCalled();
  },
};

/** Long words wrap in their own column beside the controls; the box grows, up to a point, then scrolls. */
export const LongText: Story = {
  args: {
    dock: {
      ...composer,
      text: "Make the summary shorter and say who it is for. Then add a section on how the counter staff take a phone order today, what they write down, where the paper goes, and what happens on a busy Saturday when two people call at once and the owner is at the oven. Keep the tone plain and the sentences short, and leave the delivery routes out of the first version entirely.",
    },
  },
};

/** At phone width the question keeps the box's width and the words wrap under it. */
export const Narrow: Story = {
  args: { ...asking, width: 360 },
};

export const Dark: Story = {
  args: asking,
  globals: { mode: "dark" },
};

export const DarkWorking: Story = {
  args: { dock: working },
  globals: { mode: "dark" },
};

export const DarkSending: Story = {
  ...Sending,
  globals: { mode: "dark" },
};

export const DarkQuestionPicked: Story = {
  ...QuestionPicked,
  globals: { mode: "dark" },
};

export const DarkStepGoAhead: Story = {
  ...StepGoAhead,
  globals: { mode: "dark" },
};

export const DarkScreenWaiting: Story = {
  ...ScreenWaiting,
  globals: { mode: "dark" },
};

export const DarkToolApproval: Story = {
  ...ToolApproval,
  globals: { mode: "dark" },
};

export const DarkCommentsWaiting: Story = {
  ...CommentsWaiting,
  globals: { mode: "dark" },
};

export const DarkCommentsWaitOnQuestion: Story = {
  ...CommentsWaitOnQuestion,
  globals: { mode: "dark" },
};

export const DarkChangingEarlierDocument: Story = {
  ...ChangingEarlierDocument,
  globals: { mode: "dark" },
};

/** Enter sends; Shift+Enter starts a new line instead. */
export const Keyboard: Story = {
  args: { dock: { ...composer, text: "First line" } },
  // Typing starts from words already in the box: user-event's typed characters reach the
  // textarea but not React's change handler, while real keys reach both.
  play: async ({ args, canvasElement }) => {
    const box = within(canvasElement).getByRole<HTMLTextAreaElement>("textbox");
    box.focus();
    box.setSelectionRange(box.value.length, box.value.length);
    await userEvent.keyboard("{Shift>}{Enter}{/Shift}");
    await expect(box).toHaveValue("First line\n");
    await userEvent.keyboard("{Enter}");
    await waitFor(() => expect(box).toHaveValue(""));
    await expect(args.dock.onSend).toHaveBeenCalledOnce();
  },
};

/** The hub refused the files held for the message, so they wait with its reason under them. */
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
        fault: wording.attach.fault.coordinator_not_running ?? null,
      },
    },
  },
};

/** On the last question, Continue's tooltip says it sends the answers. */
export const QuestionSendHint: Story = {
  args: asking,
  beforeEach: questionAt(2, ["Phone"]),
  play: async ({ canvas, userEvent }) => {
    await userEvent.hover(
      canvas.getByRole("button", { name: wording.questions.next }),
    );
  },
};

/** The answers are on their way to the hub; Continue waits until it says it took them. */
export const QuestionSending: Story = {
  args: { ...asking, waiting: "questionSending" },
  beforeEach: questionAt(2, ["Phone"]),
  play: async ({ canvas, userEvent }) => {
    await userEvent.click(
      canvas.getByRole("button", { name: wording.questions.next }),
    );
  },
};

const picked = fn();
const unpicked = fn();
const sentPick = fn((_words: string) => true);
const sentNext = fn((_words: string) => true);

const inspiration = [
  {
    id: "quick",
    label: "Choose a quick design",
    description: "Start from one of the designs above.",
  },
  {
    id: "help",
    label: "Help me come up with a design",
    description: "I will ask a few questions about the feel you want.",
  },
  {
    id: "own",
    label: "I have some inspiration",
    description: "Paste links, drop in screenshots or describe what you like.",
  },
  // A screen's labels may repeat; only the id says which option was picked.
  {
    id: "own-site",
    label: "I have some inspiration",
    description: "Point me at a site you like.",
  },
];

// The chip a screen shows for its pick: the quick design names the design it starts from.
function chipOf(
  chosen: string | undefined,
  design: string,
  disabled: boolean,
  onRemove: () => void,
) {
  const option = inspiration.find((item) => item.id === chosen);
  if (option === undefined) return undefined;
  if (option.id === "quick")
    return { label: `Use ${design}`, disabled, onRemove };
  return { label: option.label, disabled, onRemove };
}

// A screen over the page that asks in the box, shows its pick as a chip and offers Send, as a
// plugin's view would.
function AskingView({
  topic,
  take,
  design = "Corner bakery",
  disabled = false,
}: {
  topic: string;
  take: (words: string) => boolean;
  /** The design a quick pick starts from. */
  design?: string | undefined;
  /** The screen's answer is on its way. */
  disabled?: boolean;
}) {
  const [chosen, setChosen] = useState<string | undefined>("quick");
  usePromptSend(take);
  usePromptPlaceholder(`Add details for ${topic}…`);
  usePromptToken(
    chipOf(chosen, design, disabled, () => {
      unpicked();
      setChosen(undefined);
    }),
  );
  usePromptAsk({
    topic,
    question: "Do you have any inspiration you would like me to explore?",
    options: inspiration.map((option) => {
      if (option.id !== "quick" || chosen !== "quick") return option;
      return { ...option, description: "Start from Corner bakery." };
    }),
    chosen,
    disabled,
    // As on the design screen, a second press on the option picked clears the pick.
    onPick: (id) => {
      picked(id);
      if (id === chosen) setChosen(undefined);
      else setChosen(id);
    },
  });
  return null;
}

// The view over the page shares the box, as the room does: one screen at a time, which Hand over
// replaces with the next in one render and Put away closes.
function OverThePage({
  dock,
  width = 714,
  screenSending = false,
  design,
}: Args) {
  const ports = useBoxPorts();
  const [shown, setShown] = useState<"first" | "next" | null>("first");
  return (
    <div style={{ width: `min(${String(width)}px, 100%)`, margin: "0 auto" }}>
      <button type="button" onClick={() => setShown("next")}>
        Hand over
      </button>
      <button type="button" onClick={() => setShown(null)}>
        Put away
      </button>
      <InBox ports={ports} as="space">
        {shown === "first" && (
          <AskingView
            key="first"
            topic="Inspiration"
            take={sentPick}
            design={design}
            disabled={screenSending}
          />
        )}
        {shown === "next" && (
          <AskingView key="next" topic="Palette" take={sentNext} />
        )}
      </InBox>
      <RoomDockView dock={dock} ports={ports} />
    </div>
  );
}

const panelOf = (canvasElement: HTMLElement) => {
  const panel = canvasElement.querySelector<HTMLElement>(
    '[data-slot="composer-panel"]',
  );
  if (panel === null) throw new Error("No panel in the box");
  return within(panel);
};

const chip = '[data-slot="box-token"]';

/**
 * A screen over the page asks in the box: the question above the typing row, the screen's pick
 * marked and standing as a chip in the row.
 */
export const ScreenAsks: Story = {
  args: {
    dock: { ...composer, placeholder: "Or describe what you have in mind…" },
  },
  render: OverThePage,
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(
        panelOf(canvasElement).getByRole("radio", { name: /quick design/ }),
      ).toBeChecked(),
    );
  },
};

/**
 * A pick reaches the screen by its option's id, even where two options share a label; a second
 * press on it reaches the screen again, which clears it; closing the screen takes the question away.
 */
export const ScreenAsksPicked: Story = {
  ...ScreenAsks,
  play: async ({ canvas, canvasElement, userEvent }) => {
    const box = () => panelOf(canvasElement);
    await waitFor(() => expect(box().getAllByRole("radio")).toHaveLength(4));
    await userEvent.click(box().getByRole("radio", { name: /Help me/ }));
    await expect(picked).toHaveBeenCalledWith("help");
    await expect(box().getByRole("radio", { name: /Help me/ })).toBeChecked();
    const [own, ownSite] = box().getAllByRole("radio", { name: /inspiration/ });
    await userEvent.click(ownSite!);
    await expect(picked).toHaveBeenLastCalledWith("own-site");
    await expect(ownSite).toBeChecked();
    await expect(own).not.toBeChecked();
    await userEvent.click(ownSite!);
    await expect(picked).toHaveBeenLastCalledWith("own-site");
    await waitFor(() => expect(canvasElement.querySelector(chip)).toBeNull());
    await expect(ownSite).not.toBeChecked();
    await userEvent.click(canvas.getByRole("button", { name: "Put away" }));
    await waitFor(() => {
      expect(canvas.queryByRole("radio")).not.toBeInTheDocument();
      expect(canvasElement.querySelector(chip)).toBeNull();
    });
  },
};

/**
 * ↑↓ move between a screen's options without picking, as on the coordinator's card; a held digit
 * picks once.
 */
export const ScreenAsksKeys: Story = {
  ...ScreenAsks,
  play: async ({ canvasElement, userEvent }) => {
    const box = () => panelOf(canvasElement);
    await waitFor(() => expect(box().getAllByRole("radio")).toHaveLength(4));
    const [quick, help] = box().getAllByRole("radio");
    quick!.focus();
    await userEvent.keyboard("{ArrowDown}");
    await expect(help).toHaveFocus();
    await expect(quick).toBeChecked();
    await expect(picked).not.toHaveBeenCalled();
    fireEvent.keyDown(help!, { key: "3", repeat: true });
    await expect(picked).not.toHaveBeenCalled();
    await userEvent.keyboard("3");
    await expect(picked).toHaveBeenCalledOnce();
    await expect(picked).toHaveBeenCalledWith("own");
  },
};

/**
 * One screen handing over to the next leaves the box the next one's question, chip, placeholder
 * and Send; once it closes too, the box has its own again.
 */
export const ScreenAsksHandedOver: Story = {
  ...ScreenAsks,
  play: async ({ args, canvas, canvasElement, userEvent }) => {
    const words = () => canvas.getByRole("textbox");
    await waitFor(() =>
      expect(canvasElement.querySelector(chip)).not.toBeNull(),
    );
    await userEvent.click(canvas.getByRole("button", { name: "Hand over" }));
    await waitFor(() =>
      expect(panelOf(canvasElement).getByText("Palette")).toBeVisible(),
    );
    await expect(words()).toHaveAttribute(
      "placeholder",
      "Add details for Palette…",
    );
    await expect(canvasElement.querySelector(chip)).not.toBeNull();
    await userEvent.click(submit(canvasElement));
    await expect(sentNext).toHaveBeenCalledWith("");
    await expect(sentPick).not.toHaveBeenCalled();
    await userEvent.click(canvas.getByRole("button", { name: "Put away" }));
    await waitFor(() =>
      expect(words()).toHaveAttribute("placeholder", args.dock.placeholder),
    );
    await expect(canvasElement.querySelector(chip)).toBeNull();
  },
};

/**
 * The screen's pick stands as a chip left of the words, and Send sends it with nothing typed; its
 * cross drops the pick, and with no chip and no words Send waits.
 */
export const ScreenPickChip: Story = {
  ...ScreenAsks,
  play: async ({ canvas, canvasElement, userEvent }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector(chip)).toHaveTextContent(
        "Use Corner bakery",
      ),
    );
    await expect(submit(canvasElement)).not.toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await userEvent.click(submit(canvasElement));
    await expect(sentPick).toHaveBeenCalledWith("");
    await userEvent.click(
      canvas.getByRole("button", {
        name: wording.promptBox.removePick("Use Corner bakery"),
      }),
    );
    await expect(unpicked).toHaveBeenCalledOnce();
    await waitFor(() => expect(canvasElement.querySelector(chip)).toBeNull());
    await expect(submit(canvasElement)).toHaveAttribute(
      "aria-disabled",
      "true",
    );
  },
};

/** While the screen's answer is on its way, its question and its chip both hold the pick. */
export const ScreenPickSending: Story = {
  ...ScreenAsks,
  args: { ...ScreenAsks.args, screenSending: true },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector(chip)).not.toBeNull(),
    );
    const cross = canvasElement.querySelector(`${chip} button`);
    await expect(cross).toBeDisabled();
  },
};

/** On a phone, a chip with a long name cuts its words short and keeps its cross and the words' room. */
export const ScreenPickLongName: Story = {
  ...ScreenAsks,
  args: { ...ScreenAsks.args, width: 390, design: "W".repeat(96) },
  play: async ({ canvasElement }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector(chip)).not.toBeNull(),
    );
    const row = canvasElement.querySelector('[data-slot="prompt-input"]');
    const token = canvasElement.querySelector(chip);
    const cross = canvasElement.querySelector(`${chip} button`);
    const field = canvasElement.querySelector(
      '[data-slot="prompt-input-field"]',
    );
    if (row === null || token === null || cross === null || field === null)
      throw new Error("No typing row");
    await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth);
    const edge = row.getBoundingClientRect().right;
    await expect(cross.getBoundingClientRect().right).toBeLessThanOrEqual(edge);
    await expect(field.getBoundingClientRect().width).toBeGreaterThanOrEqual(
      token.getBoundingClientRect().width,
    );
  },
};

/** While specialists work, a pick standing as a chip keeps Send: a click sends it, as Enter does. */
export const ScreenPickWhileWorking: Story = {
  ...ScreenAsks,
  args: { dock: working },
  play: async ({ canvasElement, userEvent }) => {
    await waitFor(() =>
      expect(canvasElement.querySelector(chip)).not.toBeNull(),
    );
    await userEvent.click(submit(canvasElement));
    await expect(sentPick).toHaveBeenCalledWith("");
    await expect(working.onStop).not.toHaveBeenCalled();
  },
};

/** Files held over the box: it rings itself and says a drop attaches them. */
export const DroppingFiles: Story = {
  play: async ({ canvasElement }) => {
    const zone = canvasElement.querySelector(
      '[data-slot="attachment-drop-zone"]',
    );
    const dataTransfer = new DataTransfer();
    dataTransfer.items.add(new File(["Order,Cake"], "saturday-orders.csv"));
    zone?.dispatchEvent(
      new DragEvent("dragenter", { bubbles: true, dataTransfer }),
    );
    await within(canvasElement).findByText(wording.conversation.dropFiles);
  },
};
