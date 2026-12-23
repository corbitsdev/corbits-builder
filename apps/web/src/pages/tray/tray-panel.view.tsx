import { useEffect, type PointerEvent } from "react";
import {
  needsYou,
  sections,
  type ProjectStanding,
} from "@corbits-builder/schemas/notifications";
import { ProjectMark } from "../../components/project-mark.tsx";
import { wording } from "../../config.ts";
import { isRecommended, shownLabel } from "../../lib/recommended.ts";
import styles from "./tray-panel.module.css";
import type { TrayPanelViewProps } from "./tray-panel.types.ts";

/**
 * What the menu bar's item opens: each project by where it stands, and the app's few commands. It
 * paints no ground of its own, since the desktop window lays the system's material behind it.
 */
export function TrayPanelView({
  projects,
  sent,
  onAnswer,
  onShow,
  onOpen,
  onNewProject,
  onSettings,
  onQuit,
  panelRef,
}: TrayPanelViewProps) {
  // On the window: with no row highlighted the keys go to the page, not to the menu.
  useEffect(() => {
    window.addEventListener("keydown", stepRow);
    return () => window.removeEventListener("keydown", stepRow);
  }, []);
  return (
    <div
      ref={panelRef}
      className={styles.panel}
      role="menu"
      aria-label={wording.tray.label}
      onPointerMove={pointAtRow}
      onPointerLeave={rest}
    >
      <div className={styles.commands}>
        <Command onClick={onShow}>{wording.tray.openBuilder}</Command>
      </div>
      <hr className={styles.separator} />
      <div className={styles.list}>
        <Projects
          projects={projects}
          sent={sent}
          onAnswer={onAnswer}
          onOpen={onOpen}
        />
      </div>
      <hr className={styles.separator} />
      <div className={styles.commands}>
        <Command onClick={onNewProject}>{wording.shell.newProject}</Command>
        <Command onClick={onSettings}>{wording.shell.settings}</Command>
        <Command onClick={onQuit}>{wording.tray.quit}</Command>
      </div>
    </div>
  );
}

/** Takes the highlight away: a menu has none where the pointer is on no row. */
function rest() {
  (document.activeElement as HTMLElement | null)?.blur();
}

// A menu has one highlighted row, so the pointer moves the focus. Not on a mere hover: a list
// that scrolls under a still pointer would take the highlight back from the keys.
function pointAtRow({ target }: PointerEvent) {
  const row = (target as Element).closest("button");
  if (row === null) rest();
  else if (row !== document.activeElement) row.focus({ preventScroll: true });
}

/** The arrow keys walk the rows and stop at the ends, as a menu of the system does. */
function stepRow(event: KeyboardEvent) {
  const rows = [
    ...document.querySelectorAll<HTMLButtonElement>("button[role=menuitem]"),
  ];
  const at = rows.indexOf(document.activeElement as HTMLButtonElement);
  const to: Record<string, HTMLButtonElement | undefined> = {
    ArrowDown: rows[at + 1],
    ArrowUp: at === -1 ? rows.at(-1) : rows[at - 1],
    Home: rows[0],
    End: rows.at(-1),
  };
  if (!(event.key in to)) return;
  event.preventDefault();
  to[event.key]?.focus();
}

/** One of the app's commands, as a row that says what it does. */
function Command({
  onClick,
  children,
}: {
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      role="menuitem"
      className={styles.row}
      onClick={onClick}
    >
      <span className={styles.title}>{children}</span>
    </button>
  );
}

/** Words in place of the projects, as a menu's item that cannot be chosen. */
function Note({ children }: { children: string }) {
  return (
    <p className={styles.note} role="menuitem" aria-disabled="true">
      {children}
    </p>
  );
}

function Projects({
  projects,
  sent,
  onAnswer,
  onOpen,
}: Pick<TrayPanelViewProps, "projects" | "sent" | "onAnswer" | "onOpen">) {
  if (projects === null) return null;
  if (projects === "signedOut") return <Note>{wording.tray.signedOut}</Note>;
  if (projects.length === 0) return <Note>{wording.tray.empty}</Note>;
  return sections(projects).map(({ label, rows }) => (
    <div key={label} role="group" aria-label={label}>
      <div className={styles.label} aria-hidden="true">
        {label}
      </div>
      {rows.map(({ line, ...project }) => (
        <Row
          key={project.projectId}
          project={project}
          line={line}
          sent={project.choice ? sent[project.choice.questionId] : undefined}
          onAnswer={(label) => onAnswer(project, label)}
          onOpen={() => onOpen(project.projectId)}
        />
      ))}
    </div>
  ));
}

function Row({
  project,
  line,
  sent,
  onAnswer,
  onOpen,
}: {
  project: ProjectStanding;
  line: string | undefined;
  sent: "sending" | "failed" | undefined;
  onAnswer: (label: string) => void;
  onOpen: () => void;
}) {
  const { choice } = project;
  return (
    <>
      <button
        type="button"
        role="menuitem"
        className={styles.row}
        onClick={onOpen}
      >
        <span className={styles.title}>{project.title}</span>
        {needsYou(project.state) ? (
          <span className={styles.mark}>
            <ProjectMark state={project.state} />
          </span>
        ) : null}
        {/* An error's own words do not say it stopped, and the mark that does is not read aloud. */}
        {project.state === "error" && project.text !== undefined ? (
          <span className={styles.spoken}>{wording.tray.stopped}</span>
        ) : null}
        {line === undefined ? null : (
          // A question answered here is read whole.
          <span className={styles.detail} data-whole={choice !== undefined}>
            {line}
          </span>
        )}
      </button>
      {choice === undefined ? null : (
        <div className={styles.options} role="group" aria-label={line}>
          {choice.options.map(({ label, description }) => (
            <button
              key={label}
              type="button"
              role="menuitem"
              className={styles.row}
              // Not disabled: the pressed row keeps the highlight while its answer is on the way.
              aria-disabled={sent === "sending"}
              onClick={() => onAnswer(label)}
            >
              <span className={styles.title}>
                {shownLabel(label)}
                {isRecommended(label) ? (
                  <span className={styles.tag}>
                    {" "}
                    {wording.questions.recommended}
                  </span>
                ) : null}
              </span>
              {description === "" ? null : (
                <span className={styles.detail}>{description}</span>
              )}
            </button>
          ))}
          {/* Always there, so a screen reader hears its words arrive. */}
          <p className={styles.note} role="status">
            {sent === "sending"
              ? wording.questions.sending
              : sent === "failed"
                ? wording.tray.unsent
                : null}
          </p>
        </div>
      )}
    </>
  );
}
