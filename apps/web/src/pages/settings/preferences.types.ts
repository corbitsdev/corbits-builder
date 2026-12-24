import type { NotificationPreferences } from "@corbits-builder/schemas/notifications";
import type {
  BuilderPreferences,
  Personality,
  QuestionsPreference,
  TechnicalSpeak,
  Verbosity,
} from "@corbits-builder/schemas/settings";

export type BuilderPreferencesValue = Required<
  Omit<BuilderPreferences, "notifications">
> &
  Pick<BuilderPreferences, "notifications">;

export type PreferencesSaveState = "idle" | "saving" | "saved" | "failed";

export type BuilderPreferencesViewProps = {
  preferences: BuilderPreferencesValue | null;
  fault: string | null;
  saveState: PreferencesSaveState;
  saveError: string | null;
  desktop: boolean;
  /** Null while they are allowed. Only the Mac app can open the settings that block them. */
  blocked: { onOpenSettings?: () => void } | null;
  /** Whether Cmd+Q leaves the desktop app in the menu bar; null where the app has no such choice. */
  keepRunning: { on: boolean; onChange: (on: boolean) => void } | null;
  onRetryRead: () => void;
  onChangePersonality: (value: Personality) => void;
  onChangeVerbosity: (value: Verbosity) => void;
  onChangeTechnicalSpeak: (value: TechnicalSpeak) => void;
  onChangeQuestions: (value: QuestionsPreference) => void;
  onToggleAskBeforeDesign: (value: boolean) => void;
  onToggleAskBeforeBuild: (value: boolean) => void;
  onChangeNotifications: (next: NotificationPreferences) => void;
};
