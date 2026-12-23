import type { NotificationPreferences } from "@corbits-builder/schemas/notifications";
import type { QuestionsPreference } from "@corbits-builder/schemas/settings";
import type { OnQuit } from "../../lib/desktop-bridge.ts";

export type BuilderPersonality = "warm" | "direct" | "playful" | "formal";

export type BuilderVerbosity = "terse" | "balanced" | "detailed";

export type BuilderTechnicalSpeak = "plain" | "mixed" | "technical";

export type BuilderPreferencesValue = {
  personality: BuilderPersonality;
  verbosity: BuilderVerbosity;
  technicalSpeak: BuilderTechnicalSpeak;
  questions: QuestionsPreference;
  askBeforeDesign: boolean;
  askBeforeBuild: boolean;
  /** Not saved until the person changes one, so an older Builder still reads what was saved. */
  notifications?: NotificationPreferences;
};

export type PreferencesSaveState = "idle" | "saving" | "saved" | "failed";

export type BuilderPreferencesViewProps = {
  preferences: BuilderPreferencesValue | null;
  fault: string | null;
  saveState: PreferencesSaveState;
  saveError: string | null;
  desktop: boolean;
  /** The person refused notifications from this page, which only the browser's own settings can change. */
  browserBlocks: boolean;
  /** What the app does when the person quits it; null where it has no such choice. */
  afterQuit: {
    choice: OnQuit;
    onChange: (keep: boolean) => void;
  } | null;
  onRetryRead: () => void;
  onChangePersonality: (value: BuilderPersonality) => void;
  onChangeVerbosity: (value: BuilderVerbosity) => void;
  onChangeTechnicalSpeak: (value: BuilderTechnicalSpeak) => void;
  onChangeQuestions: (value: QuestionsPreference) => void;
  onToggleAskBeforeDesign: (value: boolean) => void;
  onToggleAskBeforeBuild: (value: boolean) => void;
  onChangeNotifications: (next: NotificationPreferences) => void;
};
