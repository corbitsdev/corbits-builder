import { Switch } from "@corbits/react-ui";
import { InfoTooltip } from "@corbits-builder/plugin-ui/tooltip";
import {
  DEFAULT_NOTIFICATIONS,
  notifyAbout,
  type NotificationKind,
  type NotificationPreferences,
} from "@corbits-builder/schemas/notifications";
import {
  PERSONALITIES,
  QUESTIONS,
  TECHNICAL_SPEAKS,
  VERBOSITIES,
  type Personality,
  type QuestionsPreference,
  type TechnicalSpeak,
  type Verbosity,
} from "@corbits-builder/schemas/settings";
import { Fragment, useId, type ReactNode } from "react";
import { wording } from "../../config.ts";
import styles from "./preferences.module.css";
import {
  Banner,
  BannerAction,
  Button,
  QuietState,
  type Tone,
} from "../../components/primitives.tsx";
import { SettingsRow, SettingsSelectRow } from "./settings-row.tsx";
import { SettingsGroup } from "./settings-section.tsx";
import type {
  BuilderPreferencesValue,
  BuilderPreferencesViewProps,
  PreferencesSaveState,
} from "./preferences.types.ts";

const text = wording.settings.preferences;

const NOTIFICATION_SWITCHES: readonly {
  label: string;
  kinds: readonly NotificationKind[];
}[] = [
  { label: text.notifications.what.decision, kinds: ["decision"] },
  { label: text.notifications.what.answer, kinds: ["answer", "step"] },
  { label: text.notifications.what.failed, kinds: ["failed"] },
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
  onChangePersonality: (value: Personality) => void;
  onChangeVerbosity: (value: Verbosity) => void;
  onChangeTechnicalSpeak: (value: TechnicalSpeak) => void;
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

function toggled<T>(values: readonly T[], value: T, on: boolean): T[] {
  return on ? [...values, value] : values.filter((entry) => entry !== value);
}

function SwitchRow({
  label,
  hint,
  checked,
  disabled = false,
  onChange,
}: {
  label: string;
  hint?: string | undefined;
  checked: boolean;
  disabled?: boolean;
  onChange: (on: boolean) => void;
}) {
  const id = useId();
  return (
    <SettingsRow label={label} hint={hint} htmlFor={id}>
      <Switch
        id={id}
        label={label}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </SettingsRow>
  );
}

function NotificationPreferencesGroup({
  notifications,
  desktop,
  blocked,
  onChange,
}: {
  notifications: NotificationPreferences;
  desktop: boolean;
  blocked: BuilderPreferencesViewProps["blocked"];
  onChange: (next: NotificationPreferences) => void;
}) {
  const { what, where } = notifications;
  const words = text.notifications;
  const place = desktop ? "computer" : "browser";
  const chosen = blocked === null && where.includes(place) ? what : [];
  return (
    <SettingsGroup title={words.title} lead={words.lead}>
      {blocked === null ? null : (
        <SettingsRow label={words.blocked} hint={words.blockedHint[place]}>
          {blocked.onOpenSettings && (
            <Button
              variant="outline"
              size="sm"
              onClick={blocked.onOpenSettings}
            >
              {words.openSettings}
            </Button>
          )}
        </SettingsRow>
      )}
      {NOTIFICATION_SWITCHES.map(({ label, kinds }) => (
        <SwitchRow
          key={label}
          label={label}
          checked={kinds.some((kind) => chosen.includes(kind))}
          disabled={blocked !== null}
          onChange={(on) => {
            const others = chosen.filter((kind) => !kinds.includes(kind));
            onChange(
              notifyAbout(
                place,
                on ? [...others, ...kinds] : others,
                notifications,
              ),
            );
          }}
        />
      ))}
    </SettingsGroup>
  );
}

export function GeneralPreferencesGroup({
  preferences,
  keepRunning,
  onChangeNotifications,
  children,
}: BuilderPreferencesViewProps & { children: ReactNode }) {
  const words = wording.settings.general;
  const notifications = preferences?.notifications ?? DEFAULT_NOTIFICATIONS;
  return (
    <SettingsGroup title={words.section}>
      {children}
      <SwitchRow
        label={words.tabStatus}
        hint={words.tabStatusHint}
        checked={notifications.where.includes("builder")}
        disabled={preferences === null}
        onChange={(on) =>
          onChangeNotifications({
            ...notifications,
            where: toggled(notifications.where, "builder", on),
          })
        }
      />
      {keepRunning === null ? null : (
        <SwitchRow
          label={words.keepRunning}
          hint={words.keepRunningHint}
          checked={keepRunning.on}
          onChange={keepRunning.onChange}
        />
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
  blocked,
  onRetryRead,
  onChangePersonality,
  onChangeVerbosity,
  onChangeTechnicalSpeak,
  onChangeQuestions,
  onToggleAskBeforeDesign,
  onToggleAskBeforeBuild,
  onChangeNotifications,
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
        blocked={blocked}
        onChange={onChangeNotifications}
      />
    </>
  );
}
