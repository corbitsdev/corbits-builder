import { useEffect, useState } from "react";
import {
  clearWorkspaceTenant,
  getServerSession,
  workspaceTenantId,
} from "../../api/auth.ts";
import { answerQuestion } from "../../api/conversation.ts";
import { followNotifications } from "../../api/notifications.ts";
import { desktopBridge } from "../../lib/desktop-bridge.ts";
import type { TrayPanelViewProps } from "./tray-panel.types.ts";

/** How long until a panel with no workspace to follow looks for one again. */
const RETRY_MS = 30_000;

const tray = desktopBridge?.tray;

/** Keeps the window as tall as the panel, whose own style caps its height. */
function fitWindow(panel: HTMLElement | null) {
  if (panel === null) return;
  const observer = new ResizeObserver(() => tray?.resize(panel.offsetHeight));
  observer.observe(panel);
  return () => observer.disconnect();
}

/**
 * Follows the open workspace's feed for the menu bar's panel. It only watches: whether the person
 * is looking at Builder is for the app's own pages to say.
 */
export function useTrayPanel(): TrayPanelViewProps {
  const [projects, setProjects] =
    useState<TrayPanelViewProps["projects"]>(null);
  const [sent, setSent] = useState<TrayPanelViewProps["sent"]>({});

  useEffect(() => {
    let stopped = false;
    let checking = false;
    let following: string | undefined;
    let stop = () => {};
    let retry: number | undefined;

    // The person signs in and out in another window, so the panel looks again each time it opens.
    const check = async () => {
      if (checking) return;
      checking = true;
      window.clearTimeout(retry);
      try {
        const session = await getServerSession();
        clearWorkspaceTenant();
        const tenantId =
          session === null ? undefined : await workspaceTenantId();
        if (stopped) return;
        if (tenantId === undefined) setProjects("signedOut");
        if (tenantId === following) return;
        stop();
        stop = () => {};
        following = tenantId;
        if (tenantId === undefined) return;
        setProjects(null);
        stop = followNotifications(tenantId, (feed) =>
          setProjects(feed.projects),
        );
      } catch {
        // The server is not answering: what shows stays until the next look.
      } finally {
        checking = false;
        if (!stopped && following === undefined)
          retry = window.setTimeout(look, RETRY_MS);
      }
    };
    const look = () => void check();

    look();
    window.addEventListener("focus", look);
    return () => {
      stopped = true;
      window.clearTimeout(retry);
      window.removeEventListener("focus", look);
      stop();
    };
  }, []);

  return {
    projects,
    sent,
    onAnswer: ({ projectId, choice }, label) => {
      if (choice === undefined) return;
      const { questionId, promptId } = choice;
      const mark = (state: "sending" | "failed") =>
        setSent((was) => ({ ...was, [questionId]: state }));
      const send = async () => {
        // Stays "sending" once taken: the feed then moves the project on, and a next question
        // has an id of its own.
        mark("sending");
        try {
          await answerQuestion(projectId, questionId, {
            answers: { [promptId]: [label] },
          });
        } catch {
          mark("failed");
        }
      };
      void send();
    },
    onShow: () => tray?.show(),
    onOpen: (projectId) => tray?.open(projectId),
    onNewProject: () => tray?.newProject(),
    onSettings: () => tray?.settings(),
    onQuit: () => tray?.quit(),
    panelRef: fitWindow,
  };
}
