import { wording } from "../../../config.ts";
import { FilesList } from "./files-list.tsx";
import { PlanTimeline } from "./plan-timeline.tsx";
import { SidebarSections } from "./sidebar-sections.tsx";
import {
  SidebarShell,
  SidebarSurface,
} from "../../../components/sidebar-shell/sidebar-shell.tsx";
import { SidebarFooter } from "../../../components/sidebar-shell/sidebar-footer.tsx";
import type { ProjectSidebarViewProps } from "./project-sidebar.types.ts";

export type { ProjectSidebarViewProps };

export function ProjectSidebarView({
  open,
  drawer,
  onDismiss,
  plan,
  files,
  sections,
  feedback,
}: ProjectSidebarViewProps) {
  return (
    <SidebarShell
      label={wording.projectShell.sidebar}
      open={open}
      drawer={drawer}
      onDismiss={onDismiss}
    >
      {plan.plan.length === 0 ? null : (
        <SidebarSurface>
          <PlanTimeline {...plan} />
        </SidebarSurface>
      )}
      {files !== undefined && files.files.length > 0 ? (
        <SidebarSurface>
          <FilesList {...files} />
        </SidebarSurface>
      ) : null}
      {sections !== undefined && sections.sections.length > 0 ? (
        <SidebarSections {...sections} />
      ) : null}
      <SidebarSurface foot>
        <SidebarFooter feedback={feedback} />
      </SidebarSurface>
    </SidebarShell>
  );
}
