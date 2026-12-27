import { QuestionOutcomes } from "../screens/question-outcome.tsx";
/**
 * The project room: one conversation with the coordinator, and a reading pane beside it for what
 * the agents file, without making chat inert during document review.
 */
import { EnableAiDialog } from "../../model-setup.tsx";
import { DeleteDialog, ProjectMenu } from "../../project-menu.tsx";
import { TabActions } from "../../../components/shell-header/tab-actions.tsx";
import { useLiveApp } from "../app/live-app.model.ts";
import { LiveAppView } from "../app/live-app.view.tsx";
import { SpaceScreen } from "../screens/plugin-screens.tsx";
import { useRoom } from "./room.model.ts";
import {
  useRoomGate,
  type ReadyRoomProps,
  type StageWorkspaceProps,
} from "./room-gate.model.ts";
import { useSidebar } from "../../../lib/sidebar-setting.ts";
import { composerKey, useUnsent } from "../../../lib/unsent.ts";
import { RoomFault, RoomSkeleton } from "./room-skeleton.tsx";
import { RoomView } from "./room.view.tsx";
import { RoomThread } from "../chat/transcript.tsx";
import {
  useDocumentPage,
  type DocumentPageProps,
} from "../documents/document-page.model.ts";
import { versionGroup } from "../documents/version-menu.tsx";
import { WrittenDocumentView } from "../documents/written-document.view.tsx";

/** The room shows its loading or fault state until its first read is in hand. */
export function StageWorkspace(props: StageWorkspaceProps) {
  const gate = useRoomGate(props);
  if (gate.state === "loading") return <LoadingRoom {...props} />;
  if (gate.state === "failed") return <RoomFault onRetry={gate.onRetry} />;
  return <ReadyRoom {...props} {...gate.room} />;
}

function LoadingRoom(props: StageWorkspaceProps) {
  const sidebar = useSidebar();
  const [draft, setDraft] = useUnsent(composerKey(props.projectId));
  return (
    <RoomSkeleton
      title={props.projectTitle}
      opening={props.openingMessage}
      draft={{ value: draft, onValueChange: setDraft }}
      sidebar={{
        open: sidebar.open,
        drawer: sidebar.drawer,
        onDismiss: sidebar.leave,
      }}
    />
  );
}

function ReadyRoom(props: ReadyRoomProps) {
  const {
    view,
    projectMenu,
    deleteDialog,
    enableAi,
    liveApp,
    spaceScreen,
    questionOutcomes,
  } = useRoom(props);
  return (
    <QuestionOutcomes value={questionOutcomes}>
      <RoomView
        {...view}
        // Over the project view the chat pulls up around the prompt box, so the person reads and
        // replies without leaving the page; with nothing said yet there is nothing to pull up.
        chat={
          view.conversation.empty === null ? (
            <RoomThread {...view.conversation.thread} />
          ) : undefined
        }
        pluginSpace={
          spaceScreen === null ? null : <SpaceScreen {...spaceScreen} />
        }
        paneParts={{
          liveApp: liveApp === null ? null : <LiveApp {...liveApp} />,
          writtenDocument: (page) => <WrittenDocument {...page} />,
          pluginPane: (pane) => <SpaceScreen {...pane} />,
        }}
      />
      {/* The project's menu opens from its tab in the shell's header. */}
      {projectMenu === null ? null : (
        <TabActions
          menu={(trigger, placement) => (
            <ProjectMenu {...projectMenu} trigger={trigger} {...placement} />
          )}
        />
      )}
      {deleteDialog === null ? null : <DeleteDialog {...deleteDialog} />}
      <EnableAiDialog {...enableAi} />
    </QuestionOutcomes>
  );
}

function LiveApp({ projectId }: { projectId: string }) {
  return <LiveAppView {...useLiveApp(projectId)} />;
}

function WrittenDocument(props: DocumentPageProps) {
  return <WrittenDocumentView {...useDocumentPage(props, versionGroup)} />;
}
