import { wording } from "../../../config.ts";
import { FilesList } from "./files-list.tsx";
import { PlanTimeline } from "./plan-timeline.tsx";
import { SidebarHeader } from "../../../components/sidebar-header/sidebar-header.tsx";
import { SidebarSections } from "./sidebar-sections.tsx";
import {
  SidebarShell,
  SidebarSurface,
} from "../../../components/sidebar-shell/sidebar-shell.tsx";
import type { ProjectSidebarViewProps } from "./project-sidebar.types.ts";

export type { ProjectSidebarViewProps };

export function ProjectSidebarView({
  project,
  menu,
  open,
  drawer,
  onToggleSidebar,
  onHome,
  onPreferences,
  plan,
  files,
  sections,
}: ProjectSidebarViewProps) {
  const hasFiles = files !== undefined && files.files.length > 0;
  const hasSections = sections !== undefined && sections.sections.length > 0;
  return (
    <SidebarShell
      label={wording.projectShell.sidebar}
      open={open}
      drawer={drawer}
      onToggle={onToggleSidebar}
      header={
        <SidebarHeader
          title={project}
          titleMenu={menu}
          onHome={onHome}
          onPreferences={onPreferences}
        />
      }
      surfaces={
        plan.plan.length === 0 ? null : (
          <SidebarSurface>
            <PlanTimeline {...plan} />
          </SidebarSurface>
        )
      }
      more={
        hasFiles || hasSections ? (
          <>
            {hasFiles ? (
              <SidebarSurface>
                <FilesList {...files} />
              </SidebarSurface>
            ) : null}
            {hasSections ? <SidebarSections {...sections} /> : null}
          </>
        ) : null
      }
    />
  );
}
