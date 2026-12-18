import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { useCopy } from "@corbits/react-ui";
import { wording } from "./config.ts";
import styles from "./App.module.css";
import { Banner, Button } from "./components/primitives.tsx";
import { Ridgeline } from "./components/ridgeline/ridgeline.tsx";
import { ShellHeaderView } from "./components/shell-header/shell-header.view.tsx";
import { TabActionsSlot } from "./components/shell-header/tab-actions.tsx";
import { WorkspaceSidebarView } from "./components/workspace-sidebar/workspace-sidebar.view.tsx";
import type { AppViewProps, BootViewProps, ServerHealth } from "./App.types.ts";

export type { AppViewProps, BootViewProps, ServerHealth } from "./App.types.ts";

export function AppView({
  current,
  roomOpen,
  sidebar,
  header,
  server,
  setupFault,
  page,
}: AppViewProps) {
  const home = current === "newProject";
  const bare = home || current === "library" || current === "settings";
  // State, not a ref, so the page draws into the selected tab's slot as soon as it is there.
  const [tabActions, setTabActions] = useState<HTMLDivElement | null>(null);
  return (
    <div
      className={styles.app}
      data-room={roomOpen ? "" : undefined}
      data-bare={bare ? "" : undefined}
    >
      <ShellHeaderView
        {...header}
        current={
          // The starting project's tab is the one selected, though its page is still home's.
          home && header.startingTab === null
            ? "home"
            : current === "settings"
              ? "settings"
              : null
        }
        tabActionsRef={setTabActions}
      />

      {roomOpen || bare ? null : <WorkspaceSidebarView {...sidebar} />}

      <main className={styles.canvas}>
        {/* Floats over the page, so it stands outside the page's own column. */}
        <ServerNotice server={server} />
        <div
          className={styles.canvasBody}
          data-fill={current === "project" ? "" : undefined}
          // A project's room, open or starting from Home, draws its own surfaces.
          data-surface={
            roomOpen || header.startingTab !== null ? undefined : "page"
          }
        >
          {server.state === "answering" && setupFault ? (
            <Banner tone="error" title={wording.workspace.setupIncomplete}>
              {setupFault}
            </Banner>
          ) : null}

          <TabActionsSlot value={tabActions}>{page}</TabActionsSlot>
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

/** Holds a screen drawn before the shell, which has no header to drag the desktop window by. */
export function TitleBarFrame({ children }: { children: ReactNode }) {
  return (
    <div className={styles.titleBarFrame}>
      <div className={styles.titleBar} aria-hidden="true" />
      {children}
    </div>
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
      <Ridgeline size={160} />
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
