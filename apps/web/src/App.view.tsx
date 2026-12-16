import { FolderOpen, Settings } from "lucide-react";
import { toast } from "sonner";
import { Button as UiButton, useCopy } from "@corbits/react-ui";
import { productName, wording } from "./config.ts";
import styles from "./App.module.css";
import { Banner, Button, Mark } from "./components/primitives.tsx";
import { WorkspaceSidebarView } from "./components/workspace-sidebar/workspace-sidebar.view.tsx";
import type { AppViewProps, BootViewProps, ServerHealth } from "./App.types.ts";

export type { AppViewProps, BootViewProps, ServerHealth } from "./App.types.ts";

function CornerHeader({
  current,
  home,
  sidebar,
}: Pick<AppViewProps, "current" | "sidebar"> & { home: boolean }) {
  return (
    <>
      {/* The way home from the other corner pages; the home page needs none. */}
      {home ? null : (
        <UiButton
          type="button"
          variant="ghost"
          size="sm"
          className={styles.brand}
          aria-label={wording.shell.home}
          onClick={sidebar.onNewProject}
        >
          <Mark size={22} />
          <span>{productName}</span>
        </UiButton>
      )}
      <nav className={styles.corner} aria-label={wording.shell.corner}>
        {sidebar.recent.length > 3 || current === "library" ? (
          <UiButton
            type="button"
            variant="ghost"
            size="sm"
            className={styles.cornerLink}
            aria-current={current === "library" ? "page" : undefined}
            onClick={sidebar.onProjects}
          >
            <FolderOpen aria-hidden="true" />
            {wording.shell.projects}
          </UiButton>
        ) : null}
        <UiButton
          type="button"
          variant="ghost"
          size="sm"
          className={styles.cornerLink}
          aria-current={current === "settings" ? "page" : undefined}
          onClick={sidebar.onSettings}
        >
          <Settings aria-hidden="true" />
          {wording.projectShell.settings}
        </UiButton>
      </nav>
    </>
  );
}

export function AppView({
  current,
  roomOpen,
  sidebar,
  server,
  setupFault,
  page,
}: AppViewProps) {
  const home = current === "newProject";
  const corner = home || current === "library" || current === "settings";
  return (
    <div
      className={styles.app}
      data-room={roomOpen ? "" : undefined}
      data-bare={corner ? "" : undefined}
    >
      {roomOpen || corner ? null : (
        <WorkspaceSidebarView
          {...sidebar}
          current={current === "project" ? null : current}
        />
      )}

      <main className={styles.canvas}>
        {/* Floats over the page, so it stands outside the page's own column. */}
        <ServerNotice server={server} />
        {corner ? (
          <CornerHeader current={current} home={home} sidebar={sidebar} />
        ) : null}
        <div
          className={styles.canvasBody}
          data-fill={current === "project" ? "" : undefined}
          // The home page lays itself out around the corner; any other page starts below it.
          data-below-corner={corner && !home ? "" : undefined}
        >
          {server.state === "answering" && setupFault ? (
            <Banner tone="error" title={wording.workspace.setupIncomplete}>
              {setupFault}
            </Banner>
          ) : null}

          {page}
        </div>
      </main>
    </div>
  );
}

/**
 * While the server cannot be reached: a small pill floating at the top of the window, a ring turning
 * beside its words, over the page rather than in it, so nothing on the page moves when it comes
 * and goes.
 */
function ServerNotice({ server }: { server: ServerHealth }) {
  if (server.state !== "notAnswering") return null;
  return (
    <p className={styles.serverNotice} data-slot="server-notice" role="status">
      <span className={styles.serverRing} aria-hidden="true" />
      {wording.server.notAnswering}
    </p>
  );
}

const BOOT_MESSAGES = {
  starting: wording.boot.starting,
  slow: wording.boot.slow,
  offline: wording.loading,
};

/**
 * The first moments, before the server has said anything.
 *
 * Deliberately not a spinner over a half-built layout: there is no layout yet,
 * because which one is right is exactly what is unknown. One line, and after a
 * while an admission that it is taking longer than it should.
 */
export function BootView({ wait }: BootViewProps) {
  return (
    <div className={styles.bootScreen} role="status" aria-live="polite">
      <span className={styles.bootMark} aria-hidden="true">
        <Mark size={44} />
      </span>
      <p className={styles.bootMessage}>{BOOT_MESSAGES[wait]}</p>
    </div>
  );
}

/** In the page's place when a project is asked for and none is open. */
export function NoProjectOpen() {
  return (
    <div className={styles.loadFailure}>
      <p className={styles.loadFailureTitle}>{wording.shell.noProjectTitle}</p>
      <p>{wording.shell.noProjectLead}</p>
    </div>
  );
}

export type ProjectLoadFailureProps = {
  /** The raw cause, kept behind a disclosure. */
  detail: string;
  onRetry: () => void;
  onBackToProjects: () => void;
};

/**
 * A failed project conversation load: plain language and a way out first, the
 * raw cause behind a disclosure rather than in a red box.
 */
export function ProjectLoadFailure({
  detail,
  onRetry,
  onBackToProjects,
}: ProjectLoadFailureProps) {
  const { copied, copy } = useCopy({ timeout: 1500 });
  const copyDetail = async () => {
    // Clipboard access can be denied, or missing outside a secure origin;
    // the text stays selectable in the disclosure.
    if (!(await copy(detail))) toast.error(wording.message.copyFailed);
  };

  return (
    <div className={styles.loadFailure}>
      <p className={styles.loadFailureTitle}>
        {wording.projectLoadFailure.title}
      </p>
      <p>{wording.projectLoadFailure.lead}</p>
      <div className={styles.loadFailureActions}>
        <Button variant="primary" onClick={onBackToProjects}>
          {wording.projectLoadFailure.back}
        </Button>
        <Button variant="secondary" onClick={onRetry}>
          {wording.action.tryAgain}
        </Button>
      </div>
      <details className={styles.loadFailureDetails}>
        <summary>{wording.projectLoadFailure.details}</summary>
        <pre>{detail}</pre>
        <Button variant="outline" onClick={() => void copyDetail()}>
          {copied
            ? wording.projectLoadFailure.copied
            : wording.projectLoadFailure.copy}
        </Button>
      </details>
    </div>
  );
}
