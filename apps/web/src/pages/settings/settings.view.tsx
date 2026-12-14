import { wording, type SettingsTab } from "../../config.ts";
import {
  Button as UiButton,
  Section,
  Tabs,
  type ThemeMode,
} from "@corbits/react-ui";
import { Tooltip } from "@corbits/react-ui/ui/tooltip";
import { ArrowLeft, Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { SettingsRow, SettingsRowValue } from "./settings-row.tsx";
import {
  SettingsGroup,
  SettingsSectionBody,
  SettingsSubhead,
} from "./settings-section.tsx";
import { PictureChoice, ThemePicture } from "./profiles/preference-choice.tsx";
import { Button, KeyHint } from "../../components/ui/components.jsx";
import { openSourceNotices } from "../../lib/open-source.ts";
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
      <header className={styles.header}>
        {back ? (
          <Tooltip
            label={
              <KeyHint
                label={wording.settings.backTo(back.to)}
                keys={[wording.settings.backKey]}
              />
            }
          >
            <UiButton
              type="button"
              variant="ghost"
              size="icon"
              className={styles.back}
              aria-label={wording.settings.backTo(back.to)}
              aria-keyshortcuts="Escape"
              onClick={back.onBack}
            >
              <ArrowLeft aria-hidden="true" />
            </UiButton>
          </Tooltip>
        ) : null}
        <h1>{wording.settings.title}</h1>
      </header>
      <Tabs
        tabs={visibleTabs}
        active={tab}
        onChange={onTabChange}
        label={wording.settings.sections}
        className={styles.tabs ?? ""}
      >
        {renderTabContent}
      </Tabs>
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

function buildAboutDiagnostics(): string {
  const path =
    typeof window !== "undefined" ? window.location.pathname : "unknown";
  const platform =
    typeof navigator !== "undefined" && Boolean(navigator.platform)
      ? navigator.platform
      : "unknown";
  const browser =
    typeof navigator !== "undefined" && navigator.userAgent !== ""
      ? navigator.userAgent
      : "unknown";
  return [
    `Builder: v${__BUILDER_VERSION__}`,
    `Path: ${path}`,
    `Platform: ${platform}`,
    `Browser: ${browser}`,
  ].join("\n");
}

async function copyAboutText(text: string): Promise<boolean> {
  if (typeof navigator === "undefined" || navigator.clipboard === undefined) {
    return false;
  }
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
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
        <p>{copy.openSourceLead}</p>
        {openSourceNotices.map((notice) => (
          <SettingsRow key={notice.name} label={notice.name} hint={notice.use}>
            <SettingsRowValue>
              {copy.kind[notice.kind]}
              <a href={notice.link} target="_blank" rel="noreferrer">
                {notice.license ?? copy.unconfirmed}
              </a>
            </SettingsRowValue>
          </SettingsRow>
        ))}
      </SettingsSectionBody>
    </Section>
  );
}

function AboutFeedback() {
  const copy = wording.settings.about;
  const [feedbackState, setFeedbackState] = useState<
    "idle" | "copied" | "failed"
  >("idle");
  const diagnostics = buildAboutDiagnostics();

  const handleCopyDiagnostics = () => {
    void (async () => {
      const ok = await copyAboutText(diagnostics);
      setFeedbackState(ok ? "copied" : "failed");
      if (ok) {
        window.setTimeout(() => setFeedbackState("idle"), 2000);
      }
    })();
  };

  return (
    <>
      <SettingsSubhead>{copy.feedback}</SettingsSubhead>
      <SettingsRow label={copy.feedbackLabel} hint={copy.feedbackHint}>
        <Button variant="outline" size="sm" onClick={handleCopyDiagnostics}>
          {feedbackState === "copied" ? (
            <Check aria-hidden="true" />
          ) : (
            <Copy aria-hidden="true" />
          )}
          {feedbackState === "copied" ? copy.copied : copy.copyDiagnostics}
        </Button>
      </SettingsRow>
      <details className={styles.diagnosticsDisclosure}>
        <summary className={styles.diagnosticsSummary}>
          View diagnostics
        </summary>
        <pre className={styles.diagnostics}>{diagnostics}</pre>
      </details>
      {feedbackState === "failed" ? (
        <p className={styles.copyError} role="alert">
          {copy.copyDiagnosticsFailed}
        </p>
      ) : null}
    </>
  );
}
