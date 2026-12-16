import { Switch } from "@corbits/react-ui";
import { InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import { InfoIcon } from "lucide-react";
import { Fragment, type ReactNode } from "react";
import { wording } from "../../config.ts";
import styles from "./preferences.module.css";
import {
  Banner,
  BannerAction,
  Button,
  QuietSelect,
  QuietState,
  type Tone,
} from "../../components/primitives.tsx";
import { SettingsRow } from "./settings-row.tsx";
import { SettingsGroup } from "./settings-section.tsx";
import type {
  BuilderPersonality,
  BuilderPreferencesValue,
  BuilderPreferencesViewProps,
  BuilderTechnicalSpeak,
  BuilderVerbosity,
  PreferencesSaveState,
} from "./preferences.types.ts";

type SelectOption<T extends string> = {
  readonly value: T;
  readonly label: string;
};

const PERSONALITY_OPTIONS: readonly SelectOption<BuilderPersonality>[] = [
  { value: "warm", label: "Friendly" },
  { value: "direct", label: "Direct" },
  { value: "playful", label: "Playful" },
  { value: "formal", label: "Formal" },
];

const VERBOSITY_OPTIONS: readonly SelectOption<BuilderVerbosity>[] = [
  { value: "terse", label: "Short" },
  { value: "balanced", label: "Balanced" },
  { value: "detailed", label: "Detailed" },
];

const TECHNICAL_SPEAK_OPTIONS: readonly SelectOption<BuilderTechnicalSpeak>[] =
  [
    { value: "plain", label: "Plain English" },
    { value: "mixed", label: "Mix of both" },
    { value: "technical", label: "Engineering terms" },
  ];

const SAVE_TONES: Record<Exclude<PreferencesSaveState, "idle">, Tone> = {
  saving: "loading",
  saved: "success",
  failed: "error",
};

const SAVE_WORDS: Record<Exclude<PreferencesSaveState, "idle">, string> = {
  saving: wording.settings.preferences.saving,
  saved: wording.settings.preferences.saved,
  failed: wording.settings.preferences.failed,
};

function findOptionValue<T extends string>(
  options: readonly SelectOption<T>[],
  raw: string,
): T | undefined {
  return options.find((option) => option.value === raw)?.value;
}

type ComparisonRow = {
  readonly option: string;
  readonly sample: string;
};

type ComparisonTip = {
  readonly prompt: string;
  readonly rows: readonly ComparisonRow[];
};

const TONE_TIP: ComparisonTip = {
  prompt: "Add a login page.",
  rows: [
    {
      option: "Friendly",
      sample: "Sure thing—your login page is ready to test.",
    },
    { option: "Direct", sample: "Added /login." },
    { option: "Playful", sample: "Login gate is up—ready to roll." },
    {
      option: "Formal",
      sample: "The login page has been implemented for review.",
    },
  ],
};

const LENGTH_TIP: ComparisonTip = {
  prompt: "Add a menu page.",
  rows: [
    { option: "Short", sample: "Menu page is ready to preview." },
    {
      option: "Balanced",
      sample:
        "Built the menu page with prices and cart totals. Ready to preview.",
    },
    {
      option: "Detailed",
      sample:
        "Built the menu page with categories, item cards, cart totals, and mobile layout. Next we can add checkout.",
    },
  ],
};

const TECHNICAL_TIP: ComparisonTip = {
  prompt: "Save orders between reloads.",
  rows: [
    {
      option: "Plain English",
      sample: "Orders now stay saved when you refresh.",
    },
    {
      option: "Mix of both",
      sample: "Orders save to a local database so they survive refreshes.",
    },
    {
      option: "Engineering",
      sample: "Added SQLite persistence via Drizzle in server/db.ts.",
    },
  ],
};

const DESIGN_CHECKIN_TIP: ComparisonTip = {
  prompt: "Design a bakery site.",
  rows: [
    {
      option: "On",
      sample: "Builder asks for approval before starting design work.",
    },
    {
      option: "Off",
      sample: "Builder starts design work without asking first.",
    },
  ],
};

const BUILD_CHECKIN_TIP: ComparisonTip = {
  prompt: "Build an invoice tracker.",
  rows: [
    {
      option: "On",
      sample: "Builder asks for approval before starting a build.",
    },
    { option: "Off", sample: "Builder starts building without asking first." },
  ],
};

function PreferenceLabel({ text, tip }: { text: string; tip: ComparisonTip }) {
  const content = (
    <div className={styles.tipCard}>
      <p className={styles.tipPrompt}>
        <strong>Example prompt:</strong> {`\u201c${tip.prompt}\u201d`}
      </p>
      <dl className={styles.tipRows}>
        {tip.rows.map((row) => (
          <Fragment key={row.option}>
            <dt className={styles.tipKey}>{row.option}</dt>
            <dd className={styles.tipValue}>{row.sample}</dd>
          </Fragment>
        ))}
      </dl>
    </div>
  );
  return (
    <>
      {text}
      <InfoTooltip label={content} className={styles.tipContent}>
        <button
          type="button"
          className={styles.tipTrigger}
          aria-label={`About ${text}`}
        >
          <InfoIcon aria-hidden="true" />
        </button>
      </InfoTooltip>
    </>
  );
}

function saveLead(saveState: PreferencesSaveState): ReactNode {
  if (saveState === "idle") {
    return "Choose the voice and level of detail Builder uses in replies.";
  }
  return (
    <span role="status">
      <QuietState tone={SAVE_TONES[saveState]}>
        {SAVE_WORDS[saveState]}
      </QuietState>
    </span>
  );
}

function PreferenceSelectRow<T extends string>({
  id,
  label,
  tip,
  value,
  options,
  onChange,
}: {
  id: string;
  label: string;
  tip: ComparisonTip;
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
}) {
  return (
    <SettingsRow
      label={<PreferenceLabel text={label} tip={tip} />}
      htmlFor={id}
    >
      <QuietSelect
        id={id}
        aria-label={label}
        value={value}
        onChange={(event) => {
          const next = findOptionValue(options, event.target.value);
          if (next !== undefined) onChange(next);
        }}
      >
        {options.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </QuietSelect>
    </SettingsRow>
  );
}

function TalkPreferencesGroup({
  preferences,
  saveState,
  saveError,
  onChangePersonality,
  onChangeVerbosity,
  onChangeTechnicalSpeak,
}: {
  preferences: BuilderPreferencesValue;
  saveState: PreferencesSaveState;
  saveError: string | null;
  onChangePersonality: (value: BuilderPersonality) => void;
  onChangeVerbosity: (value: BuilderVerbosity) => void;
  onChangeTechnicalSpeak: (value: BuilderTechnicalSpeak) => void;
}) {
  return (
    <SettingsGroup title="How Builder talks to you" lead={saveLead(saveState)}>
      {saveError !== null ? <Banner tone="error" title={saveError} /> : null}
      <PreferenceSelectRow
        id="settings-pref-personality"
        label="Tone"
        tip={TONE_TIP}
        value={preferences.personality}
        options={PERSONALITY_OPTIONS}
        onChange={onChangePersonality}
      />
      <PreferenceSelectRow
        id="settings-pref-verbosity"
        label="Reply length"
        tip={LENGTH_TIP}
        value={preferences.verbosity}
        options={VERBOSITY_OPTIONS}
        onChange={onChangeVerbosity}
      />
      <PreferenceSelectRow
        id="settings-pref-technical-speak"
        label="Technical detail"
        tip={TECHNICAL_TIP}
        value={preferences.technicalSpeak}
        options={TECHNICAL_SPEAK_OPTIONS}
        onChange={onChangeTechnicalSpeak}
      />
    </SettingsGroup>
  );
}

function CheckInPreferencesGroup({
  preferences,
  onToggleAskBeforeDesign,
  onToggleAskBeforeBuild,
}: {
  preferences: BuilderPreferencesValue;
  onToggleAskBeforeDesign: (value: boolean) => void;
  onToggleAskBeforeBuild: (value: boolean) => void;
}) {
  return (
    <SettingsGroup
      title="Check-ins"
      lead="Decide when Builder should pause and ask before moving forward."
    >
      <SettingsRow
        label={
          <PreferenceLabel
            text="Ask before starting design work"
            tip={DESIGN_CHECKIN_TIP}
          />
        }
        htmlFor="settings-pref-ask-before-design"
      >
        <Switch
          id="settings-pref-ask-before-design"
          label="Ask before starting design work"
          checked={preferences.askBeforeDesign}
          onCheckedChange={onToggleAskBeforeDesign}
        />
      </SettingsRow>
      <SettingsRow
        label={
          <PreferenceLabel
            text="Ask before starting a build"
            tip={BUILD_CHECKIN_TIP}
          />
        }
        htmlFor="settings-pref-ask-before-build"
      >
        <Switch
          id="settings-pref-ask-before-build"
          label="Ask before starting a build"
          checked={preferences.askBeforeBuild}
          onCheckedChange={onToggleAskBeforeBuild}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}

export function BuilderPreferencesView({
  preferences,
  fault,
  saveState,
  saveError,
  onRetryRead,
  onChangePersonality,
  onChangeVerbosity,
  onChangeTechnicalSpeak,
  onToggleAskBeforeDesign,
  onToggleAskBeforeBuild,
}: BuilderPreferencesViewProps) {
  if (preferences === null && fault !== null) {
    return (
      <SettingsGroup title="How Builder talks to you">
        <Banner tone="error" title={fault}>
          <BannerAction>
            <Button variant="outline" onClick={onRetryRead}>
              {wording.action.retry}
            </Button>
          </BannerAction>
        </Banner>
      </SettingsGroup>
    );
  }

  if (preferences === null) {
    return (
      <SettingsGroup title="How Builder talks to you">
        <div role="status">
          <QuietState tone="loading">Reading your preferences…</QuietState>
        </div>
      </SettingsGroup>
    );
  }

  return (
    <>
      <TalkPreferencesGroup
        preferences={preferences}
        saveState={saveState}
        saveError={saveError}
        onChangePersonality={onChangePersonality}
        onChangeVerbosity={onChangeVerbosity}
        onChangeTechnicalSpeak={onChangeTechnicalSpeak}
      />
      <CheckInPreferencesGroup
        preferences={preferences}
        onToggleAskBeforeDesign={onToggleAskBeforeDesign}
        onToggleAskBeforeBuild={onToggleAskBeforeBuild}
      />
    </>
  );
}
