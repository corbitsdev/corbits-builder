import { useEffect } from "react";
import { Toaster } from "sonner";
import { useTheme } from "@corbits/react-ui";
import {
  useApp,
  useBoot,
  type AppScreen,
  type ShellPage,
} from "./App.model.ts";
import { usePointerCursorsSetting } from "./lib/pointer-cursors-setting.ts";
import {
  AppView,
  BootView,
  NoProjectOpen,
  ProjectLoadFailure,
  TitleBarFrame,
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
import { StageWorkspace } from "./pages/workspace/room/index.tsx";
import { RoomSkeleton } from "./pages/workspace/room/room-skeleton.tsx";

export function App() {
  const { resolvedMode } = useTheme();
  const pointerCursors = usePointerCursorsSetting();
  const app = useApp();

  useEffect(() => {
    document.documentElement.toggleAttribute(
      "data-pointer-cursors",
      pointerCursors,
    );
  }, [pointerCursors]);

  if (app.screen !== "shell")
    return <TitleBarFrame>{entryScreen(app, resolvedMode)}</TitleBarFrame>;

  return (
    <>
      <AppView
        {...app.view}
        page={app.page === null ? null : shellPage(app.page)}
      />
      {/* Outside the .app grid: its section would otherwise take the canvas's row. */}
      <Toaster theme={resolvedMode} richColors closeButton />
    </>
  );
}

function entryScreen(
  app: Exclude<AppScreen, { screen: "shell" }>,
  mode: ReturnType<typeof useTheme>["resolvedMode"],
) {
  switch (app.screen) {
    case "boot":
      return <Booting offline={app.offline} />;
    case "auth":
      return <Auth onSignedIn={app.onSignedIn} />;
    case "modelSetup":
      return (
        <>
          <ModelSetup onConnected={app.onConnected} onLater={app.onLater} />
          <Toaster theme={mode} richColors closeButton />
        </>
      );
    case "invite":
      return (
        <>
          <InvitationAccept invitationId={app.invitationId} />
          <Toaster theme={mode} richColors closeButton />
        </>
      );
  }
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
    case "settings":
      return <Settings {...page.props} />;
  }
}
