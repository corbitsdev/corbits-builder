import { Switch } from "@corbits/react-ui";
import { InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import {
  DEFAULT_NOTIFICATIONS,
  type NotificationChoice,
  type NotificationPreferences,
} from "@corbits-builder/schemas/notifications";
import type { QuestionsPreference } from "@corbits-builder/schemas/settings";
import { Fragment, type ReactNode } from "react";
import { wording } from "../../config.ts";
import type { BrowserNotifies } from "../../lib/browser-notifications.ts";
import styles from "./preferences.module.css";
import {
  Banner,
  BannerAction,
  Button,
  KeyHint,
  QuietState,
  type Tone,
} from "../../components/primitives.tsx";
import { SettingsRow, SettingsSelectRow } from "./settings-row.tsx";
import { SettingsGroup } from "./settings-section.tsx";
import type {
  BuilderPersonality,
  BuilderPreferencesValue,
  BuilderTechnicalSpeak,
  BuilderVerbosity,
  PreferencesSaveState,
} from "../../lib/builder-preferences.ts";
import type { BuilderPreferencesViewProps } from "./preferences.types.ts";

const text = wording.settings.preferences;

const PERSONALITIES: readonly BuilderPersonality[] = [
  "warm",
  "direct",
  "playful",
  "formal",
];

const VERBOSITIES: readonly BuilderVerbosity[] = [
  "terse",
  "balanced",
  "detailed",
];

const TECHNICAL_SPEAKS: readonly BuilderTechnicalSpeak[] = [
  "plain",
  "mixed",
  "technical",
];

const QUESTIONS: readonly QuestionsPreference[] = [
  "every_decision",
  "essentials",
  "decide_for_me",
];

const NOTIFICATION_CHOICES: readonly NotificationChoice[] = [
  "needed",
  "finished",
  "never",
];

const SAVE_TONES: Record<Exclude<PreferencesSaveState, "idle">, Tone> = {
  saving: "loading",
  saved: "success",
  failed: "error",
};

/** A choice's words: its name in the select, and how a reply reads with it. */
type ChoiceWording<T extends string> = {
  readonly label: string;
  readonly prompt: string;
  readonly options: Readonly<Record<T, string>>;
  readonly samples: Readonly<Record<T, string>>;
};

type ComparisonTip = {
  readonly prompt: string;
  readonly rows: readonly {
    readonly option: string;
    readonly sample: string;
  }[];
};

function choiceTip<T extends string>(
  values: readonly T[],
  choice: ChoiceWording<T>,
): ComparisonTip {
  return {
    prompt: choice.prompt,
    rows: values.map((value) => ({
      option: choice.options[value],
      sample: choice.samples[value],
    })),
  };
}

function checkInTip(checkIn: {
  readonly prompt: string;
  readonly on: string;
  readonly off: string;
}): ComparisonTip {
  return {
    prompt: checkIn.prompt,
    rows: [
      { option: text.on, sample: checkIn.on },
      { option: text.off, sample: checkIn.off },
    ],
  };
}

function PreferenceLabel({
  label,
  tip,
}: {
  label: string;
  tip: ComparisonTip;
}) {
  const content = (
    <div className={styles.tipCard}>
      <p className={styles.tipPrompt}>
        <strong>{text.examplePrompt}</strong> {`\u201c${tip.prompt}\u201d`}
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
      {label}
      <InfoTooltip
        label={content}
        className={styles.tipContent}
        triggerLabel={text.about(label)}
      />
    </>
  );
}

function saveLead(saveState: PreferencesSaveState): ReactNode {
  if (saveState === "idle") return text.talkLead;
  return (
    <span role="status">
      <QuietState tone={SAVE_TONES[saveState]}>{text[saveState]}</QuietState>
    </span>
  );
}

function PreferenceSelectRow<T extends string>({
  id,
  choice,
  values,
  value,
  onChange,
}: {
  id: string;
  choice: ChoiceWording<T>;
  values: readonly T[];
  value: T;
  onChange: (value: T) => void;
}) {
  return (
    <SettingsSelectRow
      id={id}
      name={choice.label}
      label={
        <PreferenceLabel label={choice.label} tip={choiceTip(values, choice)} />
      }
      values={values}
      options={choice.options}
      value={value}
      onChange={onChange}
    />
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
    <SettingsGroup title={text.talk} lead={saveLead(saveState)}>
      {saveError !== null ? <Banner tone="error" title={saveError} /> : null}
      <PreferenceSelectRow
        id="settings-pref-personality"
        choice={text.tone}
        values={PERSONALITIES}
        value={preferences.personality}
        onChange={onChangePersonality}
      />
      <PreferenceSelectRow
        id="settings-pref-verbosity"
        choice={text.length}
        values={VERBOSITIES}
        value={preferences.verbosity}
        onChange={onChangeVerbosity}
      />
      <PreferenceSelectRow
        id="settings-pref-technical-speak"
        choice={text.technical}
        values={TECHNICAL_SPEAKS}
        value={preferences.technicalSpeak}
        onChange={onChangeTechnicalSpeak}
      />
    </SettingsGroup>
  );
}

function CheckInPreferencesGroup({
  preferences,
  onChangeQuestions,
  onToggleAskBeforeDesign,
  onToggleAskBeforeBuild,
}: {
  preferences: BuilderPreferencesValue;
  onChangeQuestions: (value: QuestionsPreference) => void;
  onToggleAskBeforeDesign: (value: boolean) => void;
  onToggleAskBeforeBuild: (value: boolean) => void;
}) {
  return (
    <SettingsGroup title={text.checkIns} lead={text.checkInsLead}>
      <PreferenceSelectRow
        id="settings-pref-questions"
        choice={text.questions}
        values={QUESTIONS}
        value={preferences.questions}
        onChange={onChangeQuestions}
      />
      <SettingsRow
        label={
          <PreferenceLabel
            label={text.askBeforeDesign.label}
            tip={checkInTip(text.askBeforeDesign)}
          />
        }
        htmlFor="settings-pref-ask-before-design"
      >
        <Switch
          id="settings-pref-ask-before-design"
          label={text.askBeforeDesign.label}
          checked={preferences.askBeforeDesign}
          onCheckedChange={onToggleAskBeforeDesign}
        />
      </SettingsRow>
      <SettingsRow
        label={
          <PreferenceLabel
            label={text.askBeforeBuild.label}
            tip={checkInTip(text.askBeforeBuild)}
          />
        }
        htmlFor="settings-pref-ask-before-build"
      >
        <Switch
          id="settings-pref-ask-before-build"
          label={text.askBeforeBuild.label}
          checked={preferences.askBeforeBuild}
          onCheckedChange={onToggleAskBeforeBuild}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}

function NotificationPreferencesGroup({
  notifications,
  desktop,
  browserNotifies,
  afterQuit,
  onChange,
  onAskBrowser,
}: {
  notifications: NotificationPreferences;
  desktop: boolean;
  browserNotifies: BrowserNotifies;
  afterQuit: BuilderPreferencesViewProps["afterQuit"];
  onChange: (next: NotificationPreferences) => void;
  onAskBrowser: () => void;
}) {
  const words = text.notifications;
  const place = desktop ? "computer" : "browser";
  const choice = notifications[place];
  const browserHint =
    desktop || browserNotifies === "allowed" ? undefined : (
      <>
        {words.browserHints[browserNotifies]}{" "}
        {browserNotifies === "unasked" && choice !== "never" && (
          <Button variant="link" size="sm" onClick={onAskBrowser}>
            {words.allow}
          </Button>
        )}
      </>
    );
  const unsupported = !desktop && browserNotifies === "unsupported";
  return (
    <SettingsGroup title={words.title}>
      <SettingsSelectRow
        id="settings-pref-notifications"
        name={words.send}
        hint={browserHint}
        values={NOTIFICATION_CHOICES}
        options={words.choices}
        // The saved choice counts for the person's other browsers, so here it only reads as none.
        value={unsupported ? "never" : choice}
        disabled={unsupported}
        onChange={(next) => onChange({ ...notifications, [place]: next })}
      />
      {/* With the notifications: an app that quit cannot tell the person anything. */}
      {afterQuit === null ? null : (
        <SettingsRow
          label={<KeyHint label={words.afterQuit} keys={[words.quitKey]} />}
          hint={words.afterQuitHints[afterQuit.choice]}
          htmlFor="settings-pref-after-quit"
        >
          <Switch
            id="settings-pref-after-quit"
            label={words.afterQuit}
            checked={afterQuit.choice === "keep"}
            onCheckedChange={afterQuit.onChange}
          />
        </SettingsRow>
      )}
    </SettingsGroup>
  );
}

export function BuilderPreferencesView({
  preferences,
  fault,
  saveState,
  saveError,
  desktop,
  browserNotifies,
  afterQuit,
  onRetryRead,
  onChangePersonality,
  onChangeVerbosity,
  onChangeTechnicalSpeak,
  onChangeQuestions,
  onToggleAskBeforeDesign,
  onToggleAskBeforeBuild,
  onChangeNotifications,
  onAskBrowser,
}: BuilderPreferencesViewProps) {
  if (preferences === null && fault !== null) {
    return (
      <SettingsGroup title={text.talk}>
        <Banner tone="error" title={fault}>
          <BannerAction>
            <Button variant="outline" size="sm" onClick={onRetryRead}>
              {wording.action.retry}
            </Button>
          </BannerAction>
        </Banner>
      </SettingsGroup>
    );
  }

  if (preferences === null) {
    return (
      <SettingsGroup title={text.talk}>
        <div role="status">
          <QuietState tone="loading">{text.loading}</QuietState>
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
        onChangeQuestions={onChangeQuestions}
        onToggleAskBeforeDesign={onToggleAskBeforeDesign}
        onToggleAskBeforeBuild={onToggleAskBeforeBuild}
      />
      <NotificationPreferencesGroup
        notifications={preferences.notifications ?? DEFAULT_NOTIFICATIONS}
        desktop={desktop}
        browserNotifies={browserNotifies}
        afterQuit={afterQuit}
        onChange={onChangeNotifications}
        onAskBrowser={onAskBrowser}
      />
    </>
  );
}
