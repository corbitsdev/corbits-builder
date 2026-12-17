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
};

export type PreferencesSaveState = "idle" | "saving" | "saved" | "failed";

export type BuilderPreferencesViewProps = {
  preferences: BuilderPreferencesValue | null;
  fault: string | null;
  saveState: PreferencesSaveState;
  saveError: string | null;
  onRetryRead: () => void;
  onChangePersonality: (value: BuilderPersonality) => void;
  onChangeVerbosity: (value: BuilderVerbosity) => void;
  onChangeTechnicalSpeak: (value: BuilderTechnicalSpeak) => void;
  onChangeQuestions: (value: QuestionsPreference) => void;
  onToggleAskBeforeDesign: (value: boolean) => void;
  onToggleAskBeforeBuild: (value: boolean) => void;
};
