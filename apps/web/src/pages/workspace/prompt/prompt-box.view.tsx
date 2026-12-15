import type { ReactNode } from "react";
import { Button as UiButton } from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import {
  Banner,
  BannerAction,
  Fault,
} from "../../../components/ui/components.jsx";
import type { BoxPorts } from "./box-ports.tsx";
import { ScreenCard } from "./box-cards.tsx";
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
    case "question":
      return (
        <QuestionsCard
          question={waiting.question}
          disabled={waiting.disabled}
          onAnswer={waiting.onAnswer}
        />
      );
    case "screen":
      if (screen !== null) return screen;
      return <ScreenCard title={waiting.title} onOpen={openSpace} />;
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
        <UiButton
          type="button"
          size="sm"
          variant="outline"
          disabled={restoring}
          onClick={onRestore}
        >
          {restoring
            ? wording.archivedProject.restoring
            : wording.archivedProject.restore}
        </UiButton>
      </div>
      {fault === null ? null : <Fault>{fault}</Fault>}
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
  if (dock.kind === "modelNeeded")
    return (
      <div className={styles.notice}>
        <Banner tone="error" role="alert" title={dock.message}>
          <BannerAction>
            <UiButton
              type="button"
              size="sm"
              variant="outline"
              onClick={dock.onOpenSettings}
            >
              {wording.action.openSettings}
            </UiButton>
            <UiButton
              type="button"
              size="sm"
              variant="ghost"
              onClick={dock.onRetry}
            >
              {wording.action.retry}
            </UiButton>
          </BannerAction>
        </Banner>
      </div>
    );
  if (dock.kind === "starting")
    return (
      <div className={styles.notice}>
        <Banner title={wording.conversation.startingCoordinator} />
      </div>
    );
  if (dock.kind === "startFailed")
    return (
      <div className={styles.notice}>
        <Banner tone="error" role="alert" title={dock.message}>
          <BannerAction>
            <UiButton
              type="button"
              size="sm"
              variant="outline"
              onClick={dock.onRetry}
            >
              {wording.action.retry}
            </UiButton>
          </BannerAction>
        </Banner>
      </div>
    );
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
