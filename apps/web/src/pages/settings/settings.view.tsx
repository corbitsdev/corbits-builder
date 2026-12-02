/**
 * Settings as it looks: Providers (model connections), Profiles (which model and effort
 * each role runs on), Preferences (how Builder works with the person, and the look),
 * Collaborators (roles and invitations), Secrets (the keys plugins saved),
 * Account (who is signed in, and the export of their data, whose projects a dialog asks for),
 * and About (with its open source notices). Only what has a real backing shows.
 *
 * They are grouped into tabs. Preferences, Secrets and Account are a `SettingsGroup` per heading, the
 * other tabs' sections are the library's `Section`; their rows are
 * `SettingsRow`s. The sections that read the hub arrive as slots.
 */
import { wording, type SettingsTab } from "../../config.ts";
import {
  Button as UiButton,
  Checkbox,
  Section,
  Tabs,
  type ThemeMode,
} from "@corbits/react-ui";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import { Tooltip } from "@corbits/react-ui/ui/tooltip";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import { SettingsRow, SettingsRowValue } from "./settings-row.tsx";
import {
  SettingsGroup,
  SettingsLead,
  SettingsSectionBody,
  SettingsSubhead,
} from "./settings-section.tsx";
import { PictureChoice, ThemePicture } from "./preference-choice.tsx";
import {
  Banner,
  BannerAction,
  Button,
  KeyHint,
  QuietState,
} from "../../components.jsx";
import { openSourceNotices } from "../../open-source.ts";
import styles from "./settings.module.css";

const SETTINGS_TABS: readonly { id: SettingsTab; label: string }[] = [
  { id: "providers", label: wording.settings.tab.providers },
  { id: "profiles", label: wording.settings.tab.profiles },
  { id: "preferences", label: wording.settings.tab.preferences },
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

/** The sections that read the hub for themselves, each drawn only while its tab is open. */
export type SettingsSlots = {
  providers: ReactNode;
  profiles: ReactNode;
  collaborators: ReactNode;
  secrets: ReactNode;
  /** The Preferences tab's groups above Appearance. */
  workingPreferences: ReactNode;
  /** The Account tab's preferences, under the data export. */
  accountPreferences: ReactNode;
  /** The data export's dialog while it is open, else null. */
  exportDialog: ReactNode;
};

type AppearanceProps = {
  theme: ThemeMode;
  onThemeChange: (theme: ThemeMode) => void;
};

type DiagnosticsProps = {
  /** Opens the dialog that asks which projects the export holds. */
  onExport: () => void;
};

export type ExportDataState =
  | { state: "idle" }
  | { state: "exporting" }
  | { state: "failed"; message: string };

export type ExportDataDialogViewProps = {
  /** The workspace's projects, each with whether the export holds it. */
  projects: readonly { id: string; title: string; chosen: boolean }[];
  /** Whether the projects have been read; until they are there is nothing to choose or export. */
  projectsLoaded: boolean;
  onChoose: (projectId: string, chosen: boolean) => void;
  /** Chooses every project, or none. */
  onChooseAll: (chosen: boolean) => void;
  /** Where the export stands: idle, on its way from the hub, or failed with why. */
  exportState: ExportDataState;
  onExport: () => void;
  onClose: () => void;
};

type AccountProps = {
  name: string;
  email: string;
  signingOut: boolean;
  /** Null where there is no way to sign out, and the button is left out. */
  onSignOut: (() => void) | null;
};

export type SettingsViewProps = SettingsSlots & {
  /** The open tab. */
  tab: SettingsTab;
  onTabChange: (tab: SettingsTab) => void;
  /** Keep lower sections out of the first paint until the hub-backed groups are known. */
  preferencesLoad:
    | { state: "loading" }
    | { state: "failed"; fault: string; onRetry: () => void }
    | { state: "ready" };
  /** The theme kept in this browser. */
  appearance: AppearanceProps;
  /** The workspace's diagnostics, saved as a zip. */
  diagnostics: DiagnosticsProps;
  /** Who is signed in; null when nobody is, and the Account section is left out. */
  account: AccountProps | null;
  /** Where Settings was opened; the arrow and Escape return there. */
  back?: { to: string; onBack: () => void };
};

export function SettingsView({
  tab,
  onTabChange,
  providers,
  profiles,
  collaborators,
  secrets,
  workingPreferences,
  accountPreferences,
  exportDialog,
  preferencesLoad,
  appearance,
  diagnostics,
  account,
  back,
}: SettingsViewProps) {
  useEscapeBack(back?.onBack);
  const renderTabContent = (active: SettingsTab) => {
    if (active === "providers") {
      return providers;
    }
    if (active === "profiles") {
      return profiles;
    }
    if (active === "collaborators") {
      return collaborators;
    }
    if (active === "secrets") {
      return secrets;
    }
    if (active === "account") {
      let signedIn: ReactNode = null;
      if (account) signedIn = <Account {...account} />;
      return (
        <>
          {signedIn}
          <Diagnostics {...diagnostics} />
          {accountPreferences}
        </>
      );
    }
    if (active === "about") {
      return <About />;
    }
    return (
      <>
        <SettingsLead>{wording.settings.preferences.lead}</SettingsLead>
        {preferencesLoad.state === "loading" ? (
          <div role="status">
            <QuietState tone="loading">
              {wording.settings.preferences.loading}
            </QuietState>
          </div>
        ) : (
          <>
            {preferencesLoad.state === "failed" ? (
              <Banner tone="error" title={preferencesLoad.fault}>
                <BannerAction>
                  <Button variant="outline" onClick={preferencesLoad.onRetry}>
                    {wording.action.retry}
                  </Button>
                </BannerAction>
              </Banner>
            ) : (
              workingPreferences
            )}
            <Appearance {...appearance} />
          </>
        )}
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
        tabs={SETTINGS_TABS}
        active={tab}
        onChange={onTabChange}
        label={wording.settings.sections}
        className={styles.tabs}
      >
        {renderTabContent}
      </Tabs>
      {exportDialog}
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

function Diagnostics({ onExport }: DiagnosticsProps) {
  const copy = wording.settings.diagnostics;
  return (
    <SettingsGroup title={copy.section} lead={copy.lead}>
      <SettingsRow label={copy.exportLabel} hint={copy.exportHint}>
        <Button variant="outline" onClick={onExport}>
          {copy.exportData}
        </Button>
      </SettingsRow>
    </SettingsGroup>
  );
}

/** Asks which projects the export holds, then saves it; a failed export says why and stays open. */
export function ExportDataDialogView({
  projects,
  projectsLoaded,
  onChoose,
  onChooseAll,
  exportState,
  onExport,
  onClose,
}: ExportDataDialogViewProps) {
  const copy = wording.settings.diagnostics;
  // What had focus when the dialog opened: the Export data button.
  const opener = useRef<HTMLElement | null>(null);
  const chosen = projects.filter((project) => project.chosen).length;
  // A workspace with no project offers nothing to choose, and its export can still be saved.
  const nothingChosen = projects.length > 0 && chosen === 0;
  const exporting = exportState.state === "exporting";
  let reading: ReactNode = null;
  if (!projectsLoaded) reading = <p role="status">{wording.library.loading}</p>;
  let failure: ReactNode = null;
  if (exportState.state === "failed")
    failure = <Banner tone="error" role="alert" title={exportState.message} />;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        // Focus starts on the dialog, not on its first control: a stray Enter there would clear
        // every project.
        onOpenAutoFocus={(event) => {
          if (document.activeElement instanceof HTMLElement)
            opener.current = document.activeElement;
          event.preventDefault();
          if (event.currentTarget instanceof HTMLElement)
            event.currentTarget.focus();
        }}
        // The dialog has no trigger of its own, so closing it would leave focus on the page's body.
        onCloseAutoFocus={(event) => {
          event.preventDefault();
          opener.current?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{copy.exportData}</DialogTitle>
          <DialogDescription>{copy.exportHint}</DialogDescription>
        </DialogHeader>
        <DialogBody>
          {failure}
          {reading}
          <ExportProjects
            projects={projects}
            chosen={chosen}
            disabled={exporting}
            onChoose={onChoose}
            onChooseAll={onChooseAll}
          />
        </DialogBody>
        <DialogFooter>
          <Button disabled={exporting} onClick={onClose}>
            {wording.action.cancel}
          </Button>
          <Button
            variant="primary"
            loading={exporting}
            disabled={!projectsLoaded || nothingChosen}
            onClick={onExport}
          >
            {copy.export}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The projects an export can hold, all chosen until the person leaves one out. */
function ExportProjects({
  projects,
  chosen,
  disabled,
  onChoose,
  onChooseAll,
}: Pick<ExportDataDialogViewProps, "projects" | "onChoose" | "onChooseAll"> & {
  chosen: number;
  disabled: boolean;
}) {
  const copy = wording.settings.diagnostics;
  if (projects.length === 0) return null;
  const all = chosen === projects.length;
  let toggle: string = copy.selectAll;
  if (all) toggle = copy.clear;
  let reason: string | undefined;
  if (chosen === 0) reason = copy.chooseProject;
  return (
    <>
      <SettingsRow
        label={copy.projects}
        hint={[
          <span aria-live="polite">
            {copy.selected(chosen, projects.length)}
          </span>,
          reason,
        ]}
      >
        <Button
          variant="outline"
          size="sm"
          disabled={disabled}
          onClick={() => onChooseAll(!all)}
        >
          {toggle}
        </Button>
      </SettingsRow>
      <div
        className={styles.exportProjects}
        data-slot="export-projects"
        role="group"
        aria-label={copy.projects}
      >
        {projects.map((project) => (
          <Checkbox
            key={project.id}
            label={project.title}
            checked={project.chosen}
            disabled={disabled}
            onCheckedChange={(checked) =>
              onChoose(project.id, checked === true)
            }
          />
        ))}
      </div>
    </>
  );
}

/** Who is signed in, and a way out. The hub has no rename or
 * password-change endpoints, so there are no controls for them. */
function Account({ name, email, signingOut, onSignOut }: AccountProps) {
  return (
    <SettingsGroup title={wording.settings.account.section}>
      <SettingsRow label={name} hint={email}>
        {onSignOut ? (
          <Button variant="outline" loading={signingOut} onClick={onSignOut}>
            {wording.action.signOut}
          </Button>
        ) : null}
      </SettingsRow>
    </SettingsGroup>
  );
}

function About() {
  const copy = wording.settings.about;
  return (
    <Section title={copy.section} description={copy.lead}>
      <SettingsSectionBody>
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
