import type { ReactNode } from "react";
import { wording } from "../../../config.ts";
import { Button, Fault } from "../../../components/primitives.tsx";
import type { BoxPorts } from "./box-ports.tsx";
import { ApprovalCard, ScreenCard } from "./box-cards.tsx";
import { QuestionsCard } from "../screens/questions-card.tsx";
import type { BoxWaiting, RoomDock } from "./prompt-box.types.ts";
import { RoomComposerView, type ChatStart } from "./room-composer.view.tsx";
import styles from "./prompt-box.module.css";

export type { BoxWaiting, RoomDock };
export type { RoomComposer } from "./room-composer.view.tsx";

export function waitingCard(
  waiting: BoxWaiting | null,
  openSpace: (() => void) | undefined,
  screen: ReactNode,
): ReactNode {
  if (waiting === null) return undefined;
  switch (waiting.kind) {
    case "question": {
      if (waiting.setAside) {
        const firstHeader = waiting.question.asked.questions[0]?.header.trim();
        const title =
          firstHeader !== undefined && firstHeader.length > 0
            ? firstHeader
            : wording.questions.setAsideTitle;
        return <ScreenCard title={title} onOpen={waiting.onRestore} />;
      }
      return (
        <QuestionsCard
          question={waiting.question}
          disabled={waiting.disabled}
          onAnswer={waiting.onAnswer}
          onSetAside={waiting.onSetAside}
        />
      );
    }
    case "screen":
      if (screen !== null) return screen;
      return <ScreenCard title={waiting.title} onOpen={openSpace} />;
    case "approval":
      return (
        <ApprovalCard
          key={`${waiting.approval.artifactId}:${String(waiting.approval.version)}`}
          approval={waiting.approval}
          approving={waiting.approving}
          onApprove={waiting.onApprove}
          onOpen={waiting.onOpen}
        />
      );
    default:
      return waiting satisfies never;
  }
}

export function decides(
  waiting: BoxWaiting | null,
): waiting is Extract<BoxWaiting, { kind: "screen" }> {
  return waiting?.kind === "screen" && waiting.decides;
}

function ArchivedDock({
  restoring,
  fault,
  onRestore,
}: Extract<RoomDock, { kind: "archived" }>) {
  return (
    <div className={styles.archived}>
      <div className={styles.caution}>
        <p>{wording.archivedProject.notice}</p>
        <Button
          size="sm"
          variant="outline"
          disabled={restoring}
          onClick={onRestore}
        >
          {restoring
            ? wording.archivedProject.restoring
            : wording.archivedProject.restore}
        </Button>
      </div>
      {fault === null ? null : <Fault>{fault}</Fault>}
    </div>
  );
}

function FolderMissingDock({
  path,
  retrying,
  onRetry,
}: Extract<RoomDock, { kind: "folder_missing" }>) {
  return (
    <div className={styles.archived}>
      <div className={styles.caution}>
        <p>{wording.folderProject.missing(path)}</p>
        <Button
          size="sm"
          variant="outline"
          disabled={retrying}
          onClick={onRetry}
        >
          {retrying
            ? wording.folderProject.retrying
            : wording.folderProject.retry}
        </Button>
      </div>
    </div>
  );
}

export function RoomDockView({
  dock,
  waiting,
  actionOnly = false,
  cardAsk = null,
  chat,
  chatStart,
  ports,
}: {
  dock: RoomDock;
  ports?: BoxPorts | undefined;
  waiting?: ReactNode;
  actionOnly?: boolean;
  cardAsk?: string | null;
  chat?: ReactNode;
  chatStart?: ChatStart | undefined;
}) {
  if (dock.kind === "archived") return <ArchivedDock {...dock} />;
  if (dock.kind === "folder_missing") return <FolderMissingDock {...dock} />;
  return (
    <RoomComposerView
      {...dock}
      waiting={waiting}
      actionOnly={actionOnly}
      cardAsk={cardAsk}
      chat={chat}
      chatStart={chatStart}
      ports={ports}
    />
  );
}
