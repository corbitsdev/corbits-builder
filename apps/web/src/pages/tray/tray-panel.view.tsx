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
        <Projects projects={projects} onOpen={onOpen} />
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
  onOpen,
}: Pick<TrayPanelViewProps, "projects" | "onOpen">) {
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
            onOpen={() => onOpen(project.projectId)}
          />
        ))}
      </section>
    );
  });
}

function Row({
  project,
  onOpen,
}: {
  project: ProjectStanding;
  onOpen: () => void;
}) {
  // Under "Done" the line would say Done again.
  const line = project.state === "done" ? undefined : said(project);
  return (
    <button type="button" className={styles.row} onClick={onOpen}>
      <span className={styles.icon}>
        <ProjectMark state={project.state} />
      </span>
      <span className={styles.words}>
        <span className={styles.title}>{project.title}</span>
        {line === undefined ? null : (
          <span className={styles.detail}>{line}</span>
        )}
      </span>
      {/* Says what the click does; a project that waits on the person says it louder. */}
      <span className={styles.act} data-needs={needsYou(project.state)}>
        {wording.tray.act[project.state]}
      </span>
    </button>
  );
}
