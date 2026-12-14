import type { ReactNode } from "react";
import type { AddProviderDialogProps } from "../model-catalog.ts";
import { useProjects, type ProjectsProps } from "./projects.model.ts";
import { ProjectsView, type StartingRoomProps } from "./projects.view.tsx";
import { ProjectMenu } from "../project-menu.jsx";

export type ProjectsPageProps = ProjectsProps & {
  renderStarting: (props: StartingRoomProps) => ReactNode;
  renderProviderDialog: (props: AddProviderDialogProps) => ReactNode;
};

export function Projects({
  renderStarting,
  renderProviderDialog,
  ...props
}: ProjectsPageProps) {
  const { view, menuOf, providerDialog } = useProjects(props);
  return (
    <>
      <ProjectsView
        {...view}
        renderStarting={renderStarting}
        menu={(projectId, trigger) => (
          <ProjectMenu {...menuOf(projectId)} trigger={trigger} />
        )}
      />
      {renderProviderDialog(providerDialog)}
    </>
  );
}
