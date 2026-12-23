import type { NotificationPreferences } from "@corbits-builder/schemas/notifications";
import type { QuestionsPreference } from "@corbits-builder/schemas/settings";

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
