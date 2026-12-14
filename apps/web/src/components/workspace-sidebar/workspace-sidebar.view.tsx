import { Check, Copy, MessageSquare, Plus, Unplug, X } from "lucide-react";
import { SidebarItem } from "@corbits/react-ui";
import type { LucideIcon } from "lucide-react";
import { useRef, useState, type ReactNode, type RefObject } from "react";
import { wording } from "../../config.ts";
import { SidebarHeader } from "../sidebar-header/sidebar-header.tsx";
import {
  SidebarScroll,
  SidebarShell,
  SidebarSurface,
} from "../sidebar-shell/sidebar-shell.tsx";
import styles from "./workspace-sidebar.module.css";
import type { WorkspaceSidebarViewProps } from "./workspace-sidebar.types.ts";

export type { WorkspaceSidebarViewProps } from "./workspace-sidebar.types.ts";

export function WorkspaceSidebarView({
  name,
  open,
  drawer,
  current,
  needsProvider,
  recent,
  onToggleSidebar,
  onNewProject,
  onConnectModel,
  onOpenProject,
  onPreferences,
  onAbout,
  onFeedback,
}: WorkspaceSidebarViewProps) {
  return (
    <SidebarShell
      label={wording.shell.sidebar}
      open={open}
      drawer={drawer}
      onToggle={onToggleSidebar}
      header={
        <SidebarHeader
          title={name}
          onHome={onNewProject}
          onPreferences={onPreferences}
        />
      }
      more={
        <SidebarSurface>
          <SidebarScroll>
            <WorkspaceRows
              current={current}
              needsProvider={needsProvider}
              recent={recent}
              onNewProject={onNewProject}
              onConnectModel={onConnectModel}
              onOpenProject={onOpenProject}
            />
          </SidebarScroll>
          <SidebarFooter
            {...(onAbout === undefined ? {} : { onAbout })}
            {...(onFeedback === undefined ? {} : { onFeedback })}
          />
        </SidebarSurface>
      }
    />
  );
}

/** What starts or resumes work: a new project, connecting a model, and the projects last worked on. */
function WorkspaceRows({
  current,
  needsProvider,
  recent,
  onNewProject,
  onConnectModel,
  onOpenProject,
}: Omit<
  WorkspaceSidebarViewProps,
  | "name"
  | "open"
  | "drawer"
  | "onToggleSidebar"
  | "onPreferences"
  | "onAbout"
  | "onFeedback"
>) {
  return (
    <>
      <ul className={styles.rows}>
        <Row
          icon={Plus}
          current={current === "newProject"}
          onClick={onNewProject}
        >
          {wording.shell.newProject}
        </Row>
        {needsProvider ? (
          <Row icon={Unplug} onClick={onConnectModel}>
            {wording.shell.connectModel}
          </Row>
        ) : null}
      </ul>
      {recent.length === 0 ? null : (
        <section className={styles.group} aria-label={wording.shell.recent}>
          <h2 className={styles.heading}>{wording.shell.recent}</h2>
          <ul className={styles.rows}>
            {recent.map((project) => (
              <li key={project.id}>
                <button
                  type="button"
                  className={styles.project}
                  title={project.title}
                  onClick={() => onOpenProject(project.id)}
                >
                  {project.title}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** One of the sidebar's own rows, at the size of the plan's; marked while its page is on screen. */
function Row({
  icon: Icon,
  current = false,
  onClick,
  children,
}: {
  icon: LucideIcon;
  current?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <SidebarItem
      asChild
      className={styles.row}
      icon={<Icon aria-hidden="true" />}
    >
      <button
        type="button"
        aria-current={current ? "page" : undefined}
        onClick={onClick}
      >
        {children}
      </button>
    </SidebarItem>
  );
}

function buildDiagnosticSummary(): string {
  const path =
    typeof window !== "undefined" ? window.location.pathname : "unknown";
  const platform =
    typeof navigator !== "undefined" && String(navigator.platform) !== ""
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

async function copyToClipboard(text: string): Promise<boolean> {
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

/** Quiet version readout and technical feedback entry point at the foot of the sidebar. */
function SidebarFooter({
  onAbout,
  onFeedback,
}: {
  onAbout?: () => void;
  onFeedback?: () => void;
}) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const [versionCopied, setVersionCopied] = useState(false);
  const [diagnostics, setDiagnostics] = useState("");
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">(
    "idle",
  );

  const handleVersionClick = () => {
    if (onAbout !== undefined) {
      onAbout();
      return;
    }
    void copyVersion();
  };

  const copyVersion = async () => {
    const ok = await copyToClipboard(`Builder v${__BUILDER_VERSION__}`);
    if (!ok) return;
    setVersionCopied(true);
    window.setTimeout(() => setVersionCopied(false), 2000);
  };

  const handleFeedbackClick = () => {
    if (onFeedback !== undefined) {
      onFeedback();
      return;
    }
    setDiagnostics(buildDiagnosticSummary());
    setCopyState("idle");
    dialogRef.current?.showModal();
  };

  const handleCopyDiagnostics = () => {
    void copyDiagnostics();
  };

  const copyDiagnostics = async () => {
    const ok = await copyToClipboard(diagnostics);
    setCopyState(ok ? "copied" : "failed");
    if (ok) {
      window.setTimeout(() => setCopyState("idle"), 2000);
    }
  };

  return (
    <footer className={styles.footer} data-slot="workspace-sidebar-footer">
      <button
        type="button"
        className={styles.version}
        title={
          onAbout !== undefined
            ? `Builder v${__BUILDER_VERSION__} — open About`
            : `Copy Builder v${__BUILDER_VERSION__}`
        }
        onClick={handleVersionClick}
      >
        {versionCopied ? "Copied" : `v${__BUILDER_VERSION__}`}
      </button>
      <button
        type="button"
        className={styles.feedback}
        aria-label="Share technical feedback"
        onClick={handleFeedbackClick}
      >
        <MessageSquare aria-hidden="true" />
        <span>Feedback</span>
      </button>
      <FeedbackDialog
        dialogRef={dialogRef}
        diagnostics={diagnostics}
        copyState={copyState}
        onCopy={handleCopyDiagnostics}
      />
    </footer>
  );
}

function FeedbackDialog({
  dialogRef,
  diagnostics,
  copyState,
  onCopy,
}: {
  dialogRef: RefObject<HTMLDialogElement | null>;
  diagnostics: string;
  copyState: "idle" | "copied" | "failed";
  onCopy: () => void;
}) {
  const close = () => dialogRef.current?.close();
  return (
    <dialog
      ref={dialogRef}
      className={styles.dialog}
      aria-labelledby="sidebar-feedback-title"
      onClick={(event) => {
        if (event.target === dialogRef.current) close();
      }}
    >
      <div className={styles.dialogHeader}>
        <h2 id="sidebar-feedback-title" className={styles.dialogTitle}>
          Share technical feedback
        </h2>
        <button
          type="button"
          className={styles.dialogClose}
          aria-label="Close"
          onClick={close}
        >
          <X aria-hidden="true" />
        </button>
      </div>
      <p className={styles.dialogLead}>
        Copy these details and include what you were trying to do when reporting
        an issue to the Corbits team.
      </p>
      <pre className={styles.diagnostics}>{diagnostics}</pre>
      {copyState === "failed" ? (
        <p className={styles.dialogError} role="alert">
          Clipboard access failed. Select and copy the details above manually.
        </p>
      ) : null}
      <div className={styles.dialogActions}>
        <button type="button" className={styles.dialogAction} onClick={onCopy}>
          {copyState === "copied" ? (
            <Check aria-hidden="true" />
          ) : (
            <Copy aria-hidden="true" />
          )}
          <span>
            {copyState === "copied" ? "Copied" : "Copy diagnostics"}
          </span>
        </button>
        <button type="button" className={styles.dialogSecondary} onClick={close}>
          Close
        </button>
      </div>
    </dialog>
  );
}
