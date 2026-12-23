import { DEFAULT_NOTIFICATIONS } from "@corbits-builder/schemas/notifications";
import type { Meta, StoryObj } from "@storybook/react-vite";
import { useState } from "react";
import { fn } from "storybook/test";
import type {
  BuilderPreferencesValue,
  BuilderPreferencesViewProps,
} from "./preferences.types.ts";
import { BuilderPreferencesView } from "./preferences.view.tsx";

const defaultPreferences: BuilderPreferencesValue = {
  personality: "warm",
  verbosity: "balanced",
  technicalSpeak: "plain",
  questions: "every_decision",
  askBeforeDesign: true,
  askBeforeBuild: true,
  notifications: DEFAULT_NOTIFICATIONS,
};

function Host(args: BuilderPreferencesViewProps) {
  const [preferences, setPreferences] = useState(args.preferences);

  const patch = (next: Partial<BuilderPreferencesValue>) => {
    setPreferences((current) =>
      current === null ? null : { ...current, ...next },
    );
  };

  return (
    <BuilderPreferencesView
      {...args}
      preferences={preferences}
      onChangePersonality={(value) => {
        patch({ personality: value });
        args.onChangePersonality(value);
      }}
      onChangeVerbosity={(value) => {
        patch({ verbosity: value });
        args.onChangeVerbosity(value);
      }}
      onChangeTechnicalSpeak={(value) => {
        patch({ technicalSpeak: value });
        args.onChangeTechnicalSpeak(value);
      }}
      onChangeQuestions={(value) => {
        patch({ questions: value });
        args.onChangeQuestions(value);
      }}
      onToggleAskBeforeDesign={(value) => {
        patch({ askBeforeDesign: value });
        args.onToggleAskBeforeDesign(value);
      }}
      onToggleAskBeforeBuild={(value) => {
        patch({ askBeforeBuild: value });
        args.onToggleAskBeforeBuild(value);
      }}
      onChangeNotifications={(next) => {
        patch({ notifications: next });
        args.onChangeNotifications(next);
      }}
    />
  );
}

const meta = {
  title: "Screens/Settings/Preferences",
  component: BuilderPreferencesView,
  args: {
    preferences: defaultPreferences,
    fault: null,
    saveState: "idle",
    saveError: null,
    desktop: false,
    browserNotifies: "fine",
    afterQuit: null,
    onRetryRead: fn(),
    onChangePersonality: fn(),
    onChangeVerbosity: fn(),
    onChangeTechnicalSpeak: fn(),
    onChangeQuestions: fn(),
    onToggleAskBeforeDesign: fn(),
    onToggleAskBeforeBuild: fn(),
    onChangeNotifications: fn(),
  },
  render: (args) => <Host {...args} />,
} satisfies Meta<typeof BuilderPreferencesView>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Default: Story = {};

export const DirectTechnicalHandsOff: Story = {
  args: {
    preferences: {
      personality: "direct",
      verbosity: "terse",
      technicalSpeak: "technical",
      questions: "decide_for_me",
      askBeforeDesign: false,
      askBeforeBuild: false,
      notifications: { computer: "needed", browser: "never" },
    },
    desktop: true,
    afterQuit: { choice: "keep", onChange: fn() },
    saveState: "saved",
  },
};

/** The person chose to hear of what is done, then pressed Block when the browser asked. */
export const BrowserBlocks: Story = {
  args: {
    preferences: {
      ...defaultPreferences,
      notifications: { computer: "finished", browser: "finished" },
    },
    browserNotifies: "blocked",
  },
};

/** On an iPhone, or in Chrome on Android; the choice is for the person's other browsers. */
export const BrowserCannotNotify: Story = {
  args: { ...BrowserBlocks.args, browserNotifies: "unsupported" },
};

/** The Mac app until its first quit, which asks. */
export const BeforeFirstQuit: Story = {
  args: {
    desktop: true,
    afterQuit: { choice: "ask", onChange: fn() },
  },
};

export const QuittingStopsWork: Story = {
  args: {
    desktop: true,
    afterQuit: { choice: "quit", onChange: fn() },
  },
};

export const Saving: Story = {
  args: {
    saveState: "saving",
  },
};

export const SaveFailed: Story = {
  args: {
    saveState: "failed",
    saveError: "Could not save your preferences. Try again.",
  },
};

export const Loading: Story = {
  args: {
    preferences: null,
  },
};

export const ReadFailed: Story = {
  args: {
    preferences: null,
    fault: "Could not read your preferences.",
  },
};
