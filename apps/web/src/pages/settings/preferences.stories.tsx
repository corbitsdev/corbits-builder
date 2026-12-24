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
    blocked: null,
    keepRunning: null,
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
      notifications: {
        what: ["decision", "answer", "failed", "step"],
        where: ["computer"],
        when: "always",
      },
    },
    desktop: true,
    saveState: "saved",
  },
};

export const NotificationsBlockedByTheSystem: Story = {
  args: {
    desktop: true,
    blocked: { onOpenSettings: fn() },
  },
};

export const NotificationsBlockedByTheBrowser: Story = {
  args: {
    blocked: {},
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
