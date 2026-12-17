import { useEffect, useState, type RefObject } from "react";
import { useDismissablePopover } from "@corbits/react-ui";
import { ExternalLink, KeyRound, ListChecks } from "lucide-react";
import { PageBounded } from "@corbits-builder/plugin-ui/page";
import { dockFade } from "../dock-fade.ts";
import { wording } from "../../../config.ts";
import {
  Fault,
  InlineNote,
  uiIconClass,
  WorkingText,
} from "../../../components/primitives.tsx";
import {
  DevicePreview,
  type PreviewDevice,
} from "../design/device-preview.tsx";
import { PaneBar, type PaneBarGroup } from "../pane-bar.tsx";
import { Checklist } from "./live-app-checklist.tsx";
import type { AppState, LiveAppViewProps } from "./live-app.types.ts";
import styles from "./live-app.module.css";

const FAILED_LOG_LINES = 12;
const text = wording.liveApp;
const STATE = `${styles.state} ${dockFade}`;

function Log({ lines }: { lines: readonly string[] | undefined }) {
  if (!lines?.length) return null;
  return <pre className={styles.log}>{lines.join("\n")}</pre>;
}

/**
 * The one state the pane draws while the app is not framed: a status line at the page's inset, as a
 * document's reading and read errors are, with the output under it when there is some.
 */
function StandIn({
  app,
  onRetry,
}: {
  app: Exclude<AppState, { state: "running" }>;
  onRetry?: (() => void) | undefined;
}) {
  if (app.state === "loading")
    return (
      <div className={STATE}>
        <WorkingText role="status">{text.loading}</WorkingText>
      </div>
    );
  if (app.state === "refused" || app.state === "error")
    return (
      <div className={STATE}>
        <Fault onRetry={onRetry}>{app.reason}</Fault>
      </div>
    );
  if (app.state === "failed")
    return (
      <div className={STATE}>
        <Fault>{app.error ?? text.failed}</Fault>
        <InlineNote>{text.restarts}</InlineNote>
        {app.log?.length ? (
          <details className={styles.output}>
            <summary>{text.lastOutput}</summary>
            <Log lines={app.log.slice(-FAILED_LOG_LINES)} />
          </details>
        ) : null}
      </div>
    );
  if (app.state === "starting")
    return (
      <div className={STATE}>
        <WorkingText role="status">{text.phase[app.phase]}</WorkingText>
        {app.version === undefined ? null : (
          <InlineNote>{app.version}</InlineNote>
        )}
        <Log lines={app.log} />
      </div>
    );
  const note = {
    unavailable: text.unavailable,
    not_built: text.notBuilt,
    stopped: `${text.stopped} ${text.stoppedNote}`,
  }[app.state];
  return (
    <div className={STATE}>
      <InlineNote role="status">{note}</InlineNote>
    </div>
  );
}

function useChecklistDismiss(
  open: boolean,
  setOpen: (open: boolean) => void,
  triggerRef: RefObject<HTMLButtonElement | null>,
) {
  useEffect(() => {
    if (!open) return;
    const onPointerDown = (event: PointerEvent) => {
      if (
        event.target instanceof Element &&
        event.target.closest('[data-slot="pane-bar"]') !== null &&
        triggerRef.current?.contains(event.target) !== true
      )
        setOpen(false);
    };
    const onBlur = () =>
      setTimeout(() => {
        if (document.activeElement instanceof HTMLIFrameElement) setOpen(false);
      });
    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("blur", onBlur);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("blur", onBlur);
    };
  }, [open, setOpen, triggerRef]);
}

function buildOwnGroup(
  demoLogin: LiveAppViewProps["demoLogin"],
  url: string | undefined,
): PaneBarGroup {
  return [
    ...(demoLogin === undefined
      ? []
      : [
          {
            id: "demo-login",
            label: text.demoLogin(demoLogin.email, demoLogin.password),
            text: text.demoLogin(demoLogin.email, demoLogin.password),
            icon: <KeyRound className={uiIconClass} aria-hidden="true" />,
            note: true,
          },
        ]),
    ...(url === undefined
      ? []
      : [
          {
            id: "open",
            label: text.openInNewTab,
            icon: <ExternalLink className={uiIconClass} aria-hidden="true" />,
            onSelect: () => window.open(url, "_blank", "noopener"),
          },
        ]),
  ];
}

export function LiveAppView({
  app,
  demoLogin,
  checklist,
  files,
  onRetry,
}: LiveAppViewProps) {
  const url = "url" in app ? app.url : undefined;
  const [device, setDevice] = useState<PreviewDevice>("desktop");
  const popover = useDismissablePopover<HTMLDivElement, HTMLButtonElement>();
  useChecklistDismiss(popover.open, popover.setOpen, popover.triggerRef);
  const own = buildOwnGroup(demoLogin, url);
  const checklistGroup: PaneBarGroup =
    checklist === null
      ? []
      : [
          {
            id: "checklist",
            label: popover.open ? text.checklistHide : text.checklistShow,
            icon: <ListChecks className={uiIconClass} aria-hidden="true" />,
            active: popover.open,
            ref: popover.triggerRef,
            onSelect: () => popover.setOpen((open) => !open),
          },
        ];
  const checklistPopover =
    popover.open && checklist !== null ? (
      <Checklist markdown={checklist} onClose={popover.close} />
    ) : null;
  return (
    <div className={styles.app} data-slot="live-app">
      {app.state === "running" ? (
        <PageBounded>
          <DevicePreview
            page={{
              app: app.url,
              title: text.frameTitle,
              revision: app.revision,
            }}
            device={device}
            onDevice={setDevice}
            trailing={[own, checklistGroup, files]}
            popover={checklistPopover}
            popoverRef={popover.rootRef}
            fill
          />
        </PageBounded>
      ) : (
        <>
          <StandIn app={app} onRetry={onRetry} />
          {checklist === null && files.length === 0 ? null : (
            <PaneBar
              label={text.controls}
              groups={[own, checklistGroup, files]}
              floating
              popover={checklistPopover}
              popoverRef={popover.rootRef}
            />
          )}
        </>
      )}
    </div>
  );
}
