/**
 * New project: the landing page. One prompt to start something; the projects
 * themselves are listed in the rail.
 */
import { AddProviderDialog } from "./settings/add-provider-dialog.tsx";
import { useProjects, type ProjectsProps } from "./projects.model.ts";
import { ProjectsView } from "./projects.view.tsx";
import { ProjectMenu } from "./project-menu.jsx";

export function Projects(props: ProjectsProps) {
  const { view, menuOf, providerDialog } = useProjects(props);
  return (
    <>
      <ProjectsView
        {...view}
        menu={(projectId, trigger) => (
          <ProjectMenu {...menuOf(projectId)} trigger={trigger} />
        )}
      />
      <AddProviderDialog {...providerDialog} />
    </>
  );
}
