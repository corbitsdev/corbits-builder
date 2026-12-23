import type { NotificationPreferences } from "@corbits-builder/schemas/notifications";
import type { QuestionsPreference } from "@corbits-builder/schemas/settings";
import type { BrowserNotifies } from "../../lib/browser-notifications.ts";
import type { OnQuit } from "../../lib/desktop-bridge.ts";
import type {
  BuilderPersonality,
  BuilderPreferencesValue,
  BuilderTechnicalSpeak,
  BuilderVerbosity,
} from "../../queries/preferences.ts";

export type {
  BuilderPersonality,
  BuilderPreferencesValue,
  BuilderTechnicalSpeak,
  BuilderVerbosity,
};

export type PreferencesSaveState = "idle" | "saving" | "saved" | "failed";

export type BuilderPreferencesViewProps = {
  preferences: BuilderPreferencesValue | null;
  fault: string | null;
  saveState: PreferencesSaveState;
  saveError: string | null;
  desktop: boolean;
  browserNotifies: BrowserNotifies;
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
  /** Has the browser ask the person to allow notifications; it does so only from a click. */
  onAskBrowser: () => void;
};
