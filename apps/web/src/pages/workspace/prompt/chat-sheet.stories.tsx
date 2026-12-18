import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState, type ReactNode } from "react";
import { fn } from "storybook/test";
import room from "../room/index.module.css";
import { RoomThread } from "../chat/transcript.tsx";
import thread, { Thinking } from "../chat/transcript.stories.tsx";
import { PullHandle } from "./chat-sheet.tsx";
import { composer, working } from "./prompt-box.fixtures.ts";
import { RoomDockView } from "./prompt-box.view.tsx";

type Args = Parameters<typeof RoomDockView>[0];

const conversation = <RoomThread {...thread.args} />;

const whileWorking = {
  dock: working,
  chat: <RoomThread {...thread.args} {...Thinking.args} />,
} satisfies Partial<Args>;

function Page({ children }: { children: ReactNode }) {
  return (
    <div style={{ position: "relative", height: "100vh" }}>
      <div className={room.page} style={{ background: "var(--wb-background)" }}>
        <article
          style={{
            width: "min(640px, calc(100% - 32px))",
            margin: "64px auto 0",
            flex: 1,
          }}
        >
          <h1>Problem brief</h1>
          <p>
            Small bakeries take cake orders by phone and on paper, and lose some
            of them on busy days.
          </p>
        </article>
        {children}
      </div>
    </div>
  );
}

function Screen(args: Args) {
  const dock = args.dock.kind === "composer" ? args.dock : composer;
  const [text, setText] = useState(dock.text);
  return (
    <Page>
      <RoomDockView
        {...args}
        dock={{ ...dock, text, onTextChange: setText }}
        chatStart={{ onFullScreen: fn(), saysWork: true, ...args.chatStart }}
      />
    </Page>
  );
}

const meta = {
  title: "Screens/Workspace/Chat sheet",
  component: RoomDockView,
  parameters: { layout: "fullscreen" },
  args: { dock: composer, chat: conversation },
  render: (args) => <Screen {...args} />,
} satisfies Meta<typeof RoomDockView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const NothingRunning: Story = {};

export const PullingUp: Story = {
  args: { ...whileWorking, chatStart: { defaultPull: 40 } },
};

export const ChatOpen: Story = {
  args: { ...whileWorking, chatStart: { defaultState: "open" } },
};

export const WorkingOverPage: Story = { args: whileWorking };

export const WorkInSight: Story = {
  args: { ...whileWorking, chatStart: { saysWork: false } },
};

export const ReadyWithChat: Story = {
  args: {
    dock: {
      ...composer,
      status: {
        state: "ready",
        label: "Problem brief is ready",
        action: "Open",
        onAction: fn(),
      },
    },
  },
};

export const DarkOpen: Story = {
  args: { ...whileWorking, chatStart: { defaultState: "open" } },
  globals: { mode: "dark" },
};

export const Handle: Story = {
  parameters: { layout: "padded" },
  render: () => (
    <div style={{ display: "flex", gap: 32, alignItems: "center" }}>
      {(["rest", "dragging"] as const).map((state) => (
        <PullHandle key={state} state={state} expanded={false} onPress={fn()} />
      ))}
    </div>
  ),
};
