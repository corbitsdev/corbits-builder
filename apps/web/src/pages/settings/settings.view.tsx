import { wording, type SettingsTab } from "../../config.ts";
import { Select, Switch, type ThemeMode } from "@corbits/react-ui";
import { Tooltip } from "@corbits-builder/plugin-ui/tooltip";
import { ArrowLeft, MessageSquare } from "lucide-react";
import { useEffect } from "react";
import { FeedbackDialogView } from "../../components/feedback-dialog/feedback-dialog.view.tsx";
import type { FeedbackDialogViewProps } from "../../components/feedback-dialog/feedback-dialog.types.ts";
import { SettingsRow, SettingsRowValue } from "./settings-row.tsx";
import {
  SettingsGroup,
  SettingsPage,
  SettingsSectionBody,
} from "./settings-section.tsx";
import {
  AppIconPicture,
  PictureChoice,
  ThemePicture,
} from "./profiles/preference-choice.tsx";
import { APP_ICONS, type AppIcon } from "../../lib/desktop-bridge.ts";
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

const APP_ICON_OPTIONS = APP_ICONS.map((icon) => ({
  id: icon,
  label: wording.settings.appearance.appIcons[icon],
  picture: <AppIconPicture icon={icon} />,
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
  feedback,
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
    if (active === "about") return <About feedback={feedback} />;
    return (
      <SettingsPage title={wording.settings.tab.preferences}>
        <Appearance {...appearance} />
        {preferences}
      </SettingsPage>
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

function Appearance({
  theme,
  onThemeChange,
  appIcon,
  pointerCursors,
  onPointerCursorsChange,
}: AppearanceProps) {
  const copy = wording.settings.appearance;
  return (
    <SettingsGroup title={copy.section}>
      <SettingsRow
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
      {appIcon === null ? null : (
        <SettingsRow
          label={copy.appIcon}
          hint={copy.appIconHint}
          htmlFor="settings-app-icon"
        >
          <PictureChoice
            id="settings-app-icon"
            label={copy.appIcon}
            options={APP_ICON_OPTIONS}
            choice={appIcon.icon}
            onChoose={(icon) => appIcon.onIconChange(icon as AppIcon)}
          />
        </SettingsRow>
      )}
      <SettingsRow
        label={copy.pointerCursors}
        hint={copy.pointerCursorsHint}
        htmlFor="settings-pointer-cursors"
      >
        <Switch
          id="settings-pointer-cursors"
          label={copy.pointerCursors}
          checked={pointerCursors}
          onCheckedChange={onPointerCursorsChange}
        />
      </SettingsRow>
    </SettingsGroup>
  );
}

/** Who is signed in, and a way out. The server has no rename or
 * password-change endpoints, so there are no controls for them. */
function Account({ account }: { account: AccountProps | null }) {
  const copy = wording.settings.account;
  return (
    <SettingsPage title={wording.settings.tab.account}>
      <SettingsSectionBody>
        {account === null ? (
          <SettingsRow label={copy.signedOut} />
        ) : (
          <>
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
                  size="sm"
                  loading={account.signingOut}
                  onClick={account.onSignOut}
                >
                  {wording.action.signOut}
                </Button>
              </SettingsRow>
            ) : null}
          </>
        )}
      </SettingsSectionBody>
    </SettingsPage>
  );
}

function About({ feedback }: { feedback: FeedbackDialogViewProps }) {
  const copy = wording.settings.about;

  return (
    <SettingsPage title={wording.settings.tab.about} lead={copy.lead}>
      <SettingsSectionBody>
        <SettingsRow label={copy.version} hint={copy.versionHint}>
          <SettingsRowValue>
            <code
              className={styles.versionBadge}
            >{`v${__BUILDER_VERSION__}`}</code>
          </SettingsRowValue>
        </SettingsRow>
      </SettingsSectionBody>
      <SettingsGroup title={copy.feedback}>
        <SettingsRow label={copy.feedbackLabel} hint={copy.feedbackHint}>
          <Button
            variant="outline"
            size="sm"
            onClick={() => feedback.onOpenChange(true)}
          >
            <MessageSquare aria-hidden="true" />
            {wording.feedback.open}
          </Button>
        </SettingsRow>
        <FeedbackDialogView {...feedback} />
      </SettingsGroup>
      <SettingsGroup title={copy.openSource}>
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
      </SettingsGroup>
    </SettingsPage>
  );
}
