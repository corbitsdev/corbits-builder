import { Toaster } from "sonner";
import { useTheme } from "@corbits/react-ui";
import { useApp, useBoot, type ShellPage } from "./App.model.ts";
import {
  AppView,
  BootView,
  NoProjectOpen,
  ProjectLoadFailure,
} from "./App.view.tsx";
import { useAuth, type AuthProps } from "./pages/auth/auth.model.ts";
import { AuthView } from "./pages/auth/auth.view.tsx";
import {
  useInvitationAccept,
  type InvitationAcceptProps,
} from "./pages/invite-accept/invite-accept.model.ts";
import { InvitationAcceptView } from "./pages/invite-accept/invite-accept.view.tsx";
import { ModelSetup } from "./pages/model-setup.tsx";
import { ProjectLibrary } from "./pages/projects/project-library.jsx";
import { Projects } from "./pages/projects/projects.jsx";
import { AddProviderDialog } from "./pages/settings/providers/providers.tsx";
import { Settings } from "./pages/settings/settings.jsx";
import { SettingsDialog } from "./pages/settings/settings.view.tsx";
import { StageWorkspace } from "./pages/workspace/room/index.tsx";
import { RoomSkeleton } from "./pages/workspace/room/room-skeleton.tsx";

export function App() {
  const { resolvedMode } = useTheme();
  const app = useApp();

  if (app.screen === "boot") return <Booting offline={app.offline} />;
  if (app.screen === "auth") return <Auth onSignedIn={app.onSignedIn} />;
  if (app.screen === "modelSetup")
    return (
      <>
        <ModelSetup onConnected={app.onConnected} onLater={app.onLater} />
        <Toaster theme={resolvedMode} richColors closeButton />
      </>
    );
  if (app.screen === "invite")
    return (
      <>
        <InvitationAccept invitationId={app.invitationId} />
        <Toaster theme={resolvedMode} richColors closeButton />
      </>
    );

  return (
    <>
      <AppView
        {...app.view}
        page={app.page === null ? null : shellPage(app.page)}
      />
      {/* Over the page rather than in its place, so the page beneath keeps its state. */}
      <SettingsDialog open={app.settings.open} onClose={app.settings.onClose}>
        <Settings {...app.settings.props} />
      </SettingsDialog>
      {/* Outside the .app grid: its section would otherwise take the canvas's row. */}
      <Toaster theme={resolvedMode} richColors closeButton />
    </>
  );
}

function Booting({ offline }: { offline: boolean }) {
  return <BootView {...useBoot(offline)} />;
}

function Auth(props: AuthProps) {
  return <AuthView {...useAuth(props)} />;
}

function InvitationAccept(props: InvitationAcceptProps) {
  return <InvitationAcceptView {...useInvitationAccept(props)} />;
}

function shellPage(page: ShellPage) {
  switch (page.name) {
    case "newProject":
      return (
        <Projects
          {...page.props}
          renderStarting={(startingProps) => (
            <RoomSkeleton {...startingProps} />
          )}
          renderProviderDialog={(dialogProps) => (
            <AddProviderDialog {...dialogProps} />
          )}
        />
      );
    case "library":
      return <ProjectLibrary {...page.props} />;
    case "project":
      return <StageWorkspace key={page.props.projectId} {...page.props} />;
    case "noProject":
      return <NoProjectOpen />;
    case "projectLoadFailure":
      return <ProjectLoadFailure {...page.props} />;
  }
}
