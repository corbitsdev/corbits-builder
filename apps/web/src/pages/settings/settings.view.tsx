import { wording, type SettingsTab } from "../../config.ts";
import { Section, Select, useCopy, type ThemeMode } from "@corbits/react-ui";
import { Tooltip } from "@corbits-builder/plugin-ui/tooltip";
import { ArrowLeft, Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { buildDiagnosticSummary } from "../../lib/diagnostics.ts";
import { SettingsRow, SettingsRowValue } from "./settings-row.tsx";
import {
  SettingsGroup,
  SettingsSectionBody,
  SettingsSubhead,
} from "./settings-section.tsx";
import { PictureChoice, ThemePicture } from "./profiles/preference-choice.tsx";
import { Button, KeyHint } from "../../components/primitives.tsx";
import type {
  AccountProps,
  AppearanceProps,
  SettingsViewProps,
} from "./settings.types.ts";
import styles from "./settings.module.css";

const SETTINGS_TABS: readonly { id: SettingsTab; label: string }[] = [
  { id: "providers", label: wording.settings.tab.providers },
  { id: "preferences", label: wording.settings.tab.preferences },
  { id: "plugins", label: wording.settings.tab.plugins },
  { id: "collaborators", label: wording.settings.tab.collaborators },
  { id: "secrets", label: wording.settings.tab.secrets },
  { id: "account", label: wording.settings.tab.account },
  { id: "about", label: wording.settings.tab.about },
];

const THEME_OPTIONS = (["light", "system", "dark"] as const).map((mode) => ({
  id: mode,
  label: wording.settings.appearance.themes[mode],
  picture: <ThemePicture mode={mode} />,
}));

export function SettingsView({
  tab,
  onTabChange,
  providers,
  preferences,
  collaborators,
  secrets,
  plugins,
  appearance,
  account,
  showCollaborators = false,
  showAccount = true,
  back,
}: SettingsViewProps) {
  useEscapeBack(back?.onBack);
  const visibleTabs = SETTINGS_TABS.filter((item) => {
    if (item.id === "collaborators" && !showCollaborators) return false;
    if (item.id === "account" && !showAccount) return false;
    return true;
  });
  const handleSelectTab = (value: string) => {
    const next = visibleTabs.find((item) => item.id === value);
    if (next !== undefined) onTabChange(next.id);
  };
  const renderTabContent = (active: SettingsTab) => {
    if (active === "providers") return providers;
    if (active === "collaborators") return collaborators;
    if (active === "plugins") return plugins;
    if (active === "secrets") return secrets;
    if (active === "account") return <Account account={account} />;
    if (active === "about") return <About />;
    return (
      <>
        <Appearance {...appearance} />
        {preferences}
      </>
    );
  };
  return (
    <div className={styles.page} data-slot="settings-page">
      <nav className={styles.menu} aria-label={wording.settings.sections}>
        {back ? (
          <Tooltip
            label={
              <KeyHint
                label={wording.settings.backTo(back.to)}
                keys={[wording.settings.backKey]}
              />
            }
          >
            <button
              type="button"
              className={styles.item}
              aria-keyshortcuts="Escape"
              onClick={back.onBack}
              data-slot="settings-back"
            >
              <ArrowLeft aria-hidden="true" />
              {wording.settings.back}
            </button>
          </Tooltip>
        ) : null}
        <h1 className={styles.title}>{wording.settings.title}</h1>
        <ul className={styles.items}>
          {visibleTabs.map((item) => (
            <li key={item.id}>
              <button
                type="button"
                className={styles.item}
                aria-current={item.id === tab ? "page" : undefined}
                onClick={() => onTabChange(item.id)}
              >
                {item.label}
              </button>
            </li>
          ))}
        </ul>
        <div className={styles.mobileTabs}>
          <Select
            aria-label={wording.settings.sections}
            value={tab}
            onChange={(event) => handleSelectTab(event.target.value)}
          >
            {visibleTabs.map((item) => (
              <option key={item.id} value={item.id}>
                {item.label}
              </option>
            ))}
          </Select>
        </div>
      </nav>
      <section
        className={styles.content}
        aria-label={visibleTabs.find((item) => item.id === tab)?.label}
      >
        {renderTabContent(tab)}
      </section>
    </div>
  );
}

/**
 * Escape goes back, unless a dialog, menu or list on the page takes it first, or a field is being
 * typed in.
 */
function useEscapeBack(onBack: (() => void) | undefined) {
  useEffect(() => {
    if (onBack === undefined) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      const target = event.target;
      if (
        target instanceof HTMLElement &&
        (target.isContentEditable ||
          target.closest("input, textarea, select") !== null)
      )
        return;
      if (
        document.querySelector(
          '[role="dialog"], [role="menu"], [role="listbox"]',
        )
      )
        return;
      onBack();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [onBack]);
}

function Appearance({ theme, onThemeChange }: AppearanceProps) {
  const copy = wording.settings.appearance;
  return (
    <SettingsGroup title={copy.section} lead={copy.lead}>
      <SettingsRow
        layout="columns"
        label={copy.theme}
        hint={copy.themeHint}
        htmlFor="settings-theme"
      >
        <PictureChoice
          id="settings-theme"
          label={copy.theme}
          options={THEME_OPTIONS}
          choice={theme}
          onChoose={(mode) => onThemeChange(mode as ThemeMode)}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}

/** Who is signed in, and a way out. The server has no rename or
 * password-change endpoints, so there are no controls for them. */
function Account({ account }: { account: AccountProps | null }) {
  const copy = wording.settings.account;
  if (account === null) {
    return (
      <SettingsGroup title={copy.section}>
        <SettingsRow label={copy.signedOut} />
      </SettingsGroup>
    );
  }
  return (
    <SettingsGroup title={copy.section}>
      <SettingsRow label={copy.name}>
        <SettingsRowValue>{account.name}</SettingsRowValue>
      </SettingsRow>
      <SettingsRow label={copy.email}>
        <SettingsRowValue>{account.email}</SettingsRowValue>
      </SettingsRow>
      {account.onSignOut ? (
        <SettingsRow label={copy.session}>
          <Button
            variant="outline"
            loading={account.signingOut}
            onClick={account.onSignOut}
          >
            {wording.action.signOut}
          </Button>
        </SettingsRow>
      ) : null}
    </SettingsGroup>
  );
}

function About() {
  const copy = wording.settings.about;

  return (
    <Section title={copy.section} description={copy.lead}>
      <SettingsSectionBody>
        <SettingsRow label={copy.version} hint={copy.versionHint}>
          <SettingsRowValue>
            <code
              className={styles.versionBadge}
            >{`v${__BUILDER_VERSION__}`}</code>
          </SettingsRowValue>
        </SettingsRow>
        <AboutFeedback />
        <SettingsSubhead>{copy.openSource}</SettingsSubhead>
        <SettingsRow label={copy.openSourceLabel} hint={copy.openSourceLead}>
          <SettingsRowValue>
            <a
              href="https://github.com/corbitsdev/corbits-builder/blob/main/THIRD_PARTY_NOTICES.md"
              target="_blank"
              rel="noreferrer"
            >
              {copy.openSourceLink}
            </a>
          </SettingsRowValue>
        </SettingsRow>
      </SettingsSectionBody>
    </Section>
  );
}

function AboutFeedback() {
  const copy = wording.settings.about;
  const { copied, copy: copyText } = useCopy();
  const [copyFailed, setCopyFailed] = useState(false);
  const diagnostics = buildDiagnosticSummary();

  const handleCopyDiagnostics = () => {
    void (async () => {
      const ok = await copyText(diagnostics);
      setCopyFailed(!ok);
    })();
  };

  return (
    <>
      <SettingsSubhead>{copy.feedback}</SettingsSubhead>
      <SettingsRow label={copy.feedbackLabel} hint={copy.feedbackHint}>
        <Button variant="outline" size="sm" onClick={handleCopyDiagnostics}>
          {copied ? <Check aria-hidden="true" /> : <Copy aria-hidden="true" />}
          {copied ? copy.copied : copy.copyDiagnostics}
        </Button>
      </SettingsRow>
      <details className={styles.diagnosticsDisclosure}>
        <summary className={styles.diagnosticsSummary}>
          View diagnostics
        </summary>
        <pre className={styles.diagnostics}>{diagnostics}</pre>
      </details>
      {copyFailed ? (
        <p className={styles.copyError} role="alert">
          {copy.copyDiagnosticsFailed}
        </p>
      ) : null}
    </>
  );
}
