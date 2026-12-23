import { useEffect, useState } from "react";
import { desktopBridge } from "../../lib/desktop-bridge.ts";
import type { TrayPanelViewProps } from "./tray-panel.types.ts";

const tray = desktopBridge?.tray;

/** Keeps the window as tall as the panel, whose own style caps its height. */
function fitWindow(panel: HTMLElement | null) {
  if (panel === null) return;
  const observer = new ResizeObserver(() => tray?.resize(panel.offsetHeight));
  observer.observe(panel);
  return () => observer.disconnect();
}

/** The menu bar's panel, drawn from the feed the app's main process follows and sends. */
export function useTrayPanel(): TrayPanelViewProps {
  const [projects, setProjects] =
    useState<TrayPanelViewProps["projects"]>(null);
  const [sent, setSent] = useState<TrayPanelViewProps["sent"]>({});

  useEffect(() => {
    // The window is hidden and not closed, so a row left highlighted would be armed the next
    // time it shows.
    const rest = () => (document.activeElement as HTMLElement | null)?.blur();

    const stop = tray?.onFeed((feed) =>
      setProjects(feed === undefined ? "signedOut" : feed.projects),
    );
    window.addEventListener("blur", rest);
    return () => {
      window.removeEventListener("blur", rest);
      stop?.();
    };
  }, []);

  return {
    projects,
    sent,
    onAnswer: ({ projectId, choice }, label) => {
      if (choice === undefined) return;
      const { questionId } = choice;
      if (sent[questionId] === "sending") return;
      const mark = (state: "sending" | "failed") =>
        setSent((was) => ({ ...was, [questionId]: state }));
      const send = async () => {
        // Stays "sending" once taken: the feed then moves the project on, and a next question
        // has an id of its own.
        mark("sending");
        if (!(await tray?.answer(projectId, choice, label))) mark("failed");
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
