import {
  AppWindow,
  Plus,
  Power,
  Settings,
  type LucideIcon,
} from "lucide-react";
import {
  needsYou,
  said,
  type ProjectStanding,
} from "@corbits-builder/schemas/notifications";
import { ProjectMark } from "../../components/project-mark.tsx";
import { wording } from "../../config.ts";
import styles from "./tray-panel.module.css";
import type { TrayPanelViewProps } from "./tray-panel.types.ts";

const SECTIONS: {
  label: string;
  holds: (project: ProjectStanding) => boolean;
}[] = [
  { label: wording.tray.needsYou, holds: ({ state }) => needsYou(state) },
  { label: wording.tray.working, holds: ({ state }) => state === "working" },
  { label: wording.tray.done, holds: ({ state }) => state === "done" },
];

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
  return (
    <main
      ref={panelRef}
      className={styles.panel}
      aria-label={wording.tray.label}
    >
      <div className={styles.commands}>
        <Command icon={AppWindow} onClick={onShow}>
          {wording.tray.openBuilder}
        </Command>
      </div>
      <div className={styles.list}>
        <Projects
          projects={projects}
          sent={sent}
          onAnswer={onAnswer}
          onOpen={onOpen}
        />
      </div>
      <div className={styles.commands}>
        <Command icon={Plus} onClick={onNewProject}>
          {wording.shell.newProject}
        </Command>
        <Command icon={Settings} onClick={onSettings}>
          {wording.shell.settings}
        </Command>
        <Command icon={Power} onClick={onQuit}>
          {wording.tray.quit}
        </Command>
      </div>
    </main>
  );
}

/** One of the app's commands, as a row that says what it does. */
function Command({
  icon: Icon,
  onClick,
  children,
}: {
  icon: LucideIcon;
  onClick: () => void;
  children: string;
}) {
  return (
    <button type="button" className={styles.row} onClick={onClick}>
      <span className={styles.icon}>
        <Icon className={styles.glyph} aria-hidden="true" />
      </span>
      <span className={styles.title}>{children}</span>
    </button>
  );
}

function Projects({
  projects,
  sent,
  onAnswer,
  onOpen,
}: Pick<TrayPanelViewProps, "projects" | "sent" | "onAnswer" | "onOpen">) {
  if (projects === null) return null;
  if (projects === "signedOut")
    return <p className={styles.quiet}>{wording.tray.signedOut}</p>;
  if (projects.length === 0)
    return <p className={styles.quiet}>{wording.tray.empty}</p>;
  return SECTIONS.map(({ label, holds }) => {
    const held = projects.filter(holds);
    return held.length === 0 ? null : (
      <section key={label} aria-label={label}>
        <h2 className={styles.label}>{label}</h2>
        {held.map((project) => (
          <Row
            key={project.projectId}
            project={project}
            sent={project.choice ? sent[project.choice.questionId] : undefined}
            onAnswer={(label) => onAnswer(project, label)}
            onOpen={() => onOpen(project.projectId)}
          />
        ))}
      </section>
    );
  });
}

// As the conversation's own question card reads a label an agent marked.
const RECOMMENDED = /\s*\(recommended\)\s*$/i;

function Row({
  project,
  sent,
  onAnswer,
  onOpen,
}: {
  project: ProjectStanding;
  sent: "sending" | "failed" | undefined;
  onAnswer: (label: string) => void;
  onOpen: () => void;
}) {
  const { choice } = project;
  // Under "Done" the line would say Done again.
  const line = project.state === "done" ? undefined : said(project);
  return (
    <>
      <button type="button" className={styles.row} onClick={onOpen}>
        <span className={styles.icon}>
          <ProjectMark state={project.state} />
        </span>
        <span className={styles.words}>
          <span className={styles.title}>{project.title}</span>
          {line === undefined ? null : (
            // A question answered here is read whole.
            <span className={styles.detail} data-whole={choice !== undefined}>
              {line}
            </span>
          )}
        </span>
        {/* Says what the click does. A project that waits on the person says it louder, unless
            its options below already do. */}
        <span
          className={styles.act}
          data-needs={needsYou(project.state) && choice === undefined}
        >
          {choice === undefined
            ? wording.tray.act[project.state]
            : wording.tray.act.done}
        </span>
      </button>
      {choice === undefined ? null : (
        <div className={styles.options}>
          {choice.options.map(({ label, description }) => (
            <button
              key={label}
              type="button"
              className={styles.option}
              disabled={sent === "sending"}
              onClick={() => onAnswer(label)}
            >
              <span className={styles.optionLabel}>
                {label.replace(RECOMMENDED, "")}
                {RECOMMENDED.test(label) ? (
                  <span className={styles.tag}>{wording.tray.recommended}</span>
                ) : null}
              </span>
              {description === "" ? null : (
                <span className={styles.optionDetail}>{description}</span>
              )}
            </button>
          ))}
          {sent === undefined ? null : (
            <p className={styles.sent} role="status">
              {sent === "sending" ? wording.tray.sending : wording.tray.unsent}
            </p>
          )}
        </div>
      )}
    </>
  );
}
