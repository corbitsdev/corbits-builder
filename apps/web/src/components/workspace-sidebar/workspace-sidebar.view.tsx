import { Plus, Unplug } from "lucide-react";
import { SidebarItem } from "@corbits/react-ui";
import type { LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { wording } from "../../config.ts";
import { SidebarFooter } from "../sidebar-shell/sidebar-footer.tsx";
import {
  SidebarScroll,
  SidebarShell,
  SidebarSurface,
} from "../sidebar-shell/sidebar-shell.tsx";
import styles from "./workspace-sidebar.module.css";
import type { WorkspaceSidebarViewProps } from "./workspace-sidebar.types.ts";

export type { WorkspaceSidebarViewProps } from "./workspace-sidebar.types.ts";

export function WorkspaceSidebarView({
  open,
  drawer,
  needsProvider,
  recent,
  onDismiss,
  onNewProject,
  onConnectModel,
  onOpenProject,
  feedback,
}: WorkspaceSidebarViewProps) {
  return (
    <SidebarShell
      label={wording.shell.sidebar}
      open={open}
      drawer={drawer}
      onDismiss={onDismiss}
    >
      <SidebarSurface>
        <SidebarScroll>
          <WorkspaceRows
            needsProvider={needsProvider}
            recent={recent}
            onNewProject={onNewProject}
            onConnectModel={onConnectModel}
            onOpenProject={onOpenProject}
          />
        </SidebarScroll>
        <SidebarFooter feedback={feedback} />
      </SidebarSurface>
    </SidebarShell>
  );
}

/** What starts or resumes work: a new project, connecting a model, and the projects last worked on. */
function WorkspaceRows({
  needsProvider,
  recent,
  onNewProject,
  onConnectModel,
  onOpenProject,
}: Omit<
  WorkspaceSidebarViewProps,
  "open" | "drawer" | "onDismiss" | "feedback"
>) {
  return (
    <>
      <ul className={styles.rows}>
        <Row icon={Plus} onClick={onNewProject}>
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
                  <span className={styles.projectName} data-overflow="fade">
                    {project.title}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

/** One of the sidebar's own rows, at the size of the plan's. */
function Row({
  icon: Icon,
  onClick,
  children,
}: {
  icon: LucideIcon;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <SidebarItem
      asChild
      className={styles.row}
      icon={<Icon aria-hidden="true" />}
    >
      <button type="button" onClick={onClick}>
        {children}
      </button>
    </SidebarItem>
  );
}
