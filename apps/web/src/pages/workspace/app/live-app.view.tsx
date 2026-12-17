import { useEffect, useState, type RefObject } from "react";
import { EmptyState, useDismissablePopover } from "@corbits/react-ui";
import {
  AppWindow,
  ExternalLink,
  KeyRound,
  ListChecks,
  LoaderCircle,
  TriangleAlert,
} from "lucide-react";
import { dockFade } from "@corbits-builder/plugin-ui/dock-fade";
import { wording } from "../../../config.ts";
import { Button, uiIcon } from "../../../components/primitives.tsx";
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
const STATE = `${styles.state} ${dockFade.scroller}`;

function Log({ lines }: { lines: readonly string[] | undefined }) {
  if (!lines?.length) return null;
  return <pre className={styles.log}>{lines.join("\n")}</pre>;
}

function FailedStandIn({
  app,
}: {
  app: Extract<AppState, { state: "failed" }>;
}) {
  return (
    <div className={STATE} role="alert">
      <EmptyState
        icon={<TriangleAlert />}
        title={app.error ?? text.failed}
        description={text.restarts}
      />
      {app.log?.length ? (
        <details className={styles.output}>
          <summary>{text.lastOutput}</summary>
          <Log lines={app.log.slice(-FAILED_LOG_LINES)} />
        </details>
      ) : null}
    </div>
  );
}

/** The one centered state the pane draws while the app is not framed. */
function StandIn({
  app,
  onRetry,
}: {
  app: Exclude<AppState, { state: "running" }>;
  onRetry?: (() => void) | undefined;
}) {
  if (app.state === "loading")
    return (
      <div className={STATE} role="status">
        <EmptyState
          icon={<LoaderCircle className={styles.spinner} />}
          title={text.loading}
        />
      </div>
    );
  if (app.state === "unavailable")
    return (
      <EmptyState
        className={STATE}
        icon={<AppWindow />}
        title={text.unavailableTitle}
        description={text.unavailable}
      />
    );
  if (app.state === "refused" || app.state === "error")
    return (
      <div className={STATE} role="alert">
        <EmptyState icon={<TriangleAlert />} title={app.reason} />
        {onRetry === undefined ? null : (
          <Button variant="outline" size="sm" onClick={onRetry}>
            {wording.action.retry}
          </Button>
        )}
      </div>
    );
  if (app.state === "failed") return <FailedStandIn app={app} />;
  if (app.state === "not_built")
    return (
      <EmptyState
        className={STATE}
        icon={<AppWindow />}
        title={text.notBuiltTitle}
        description={text.notBuilt}
      />
    );
  if (app.state === "stopped")
    return (
      <EmptyState
        className={STATE}
        icon={<AppWindow />}
        title={text.stopped}
        description={text.stoppedNote}
      />
    );
  return (
    <div className={STATE} role="status">
      <EmptyState
        icon={<LoaderCircle className={styles.spinner} />}
        title={text.phase[app.phase]}
        {...(app.version === undefined ? {} : { description: app.version })}
      />
      <Log lines={app.log} />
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
            icon: <KeyRound style={uiIcon} aria-hidden="true" />,
            note: true,
          },
        ]),
    ...(url === undefined
      ? []
      : [
          {
            id: "open",
            label: text.openInNewTab,
            icon: <ExternalLink style={uiIcon} aria-hidden="true" />,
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
            icon: <ListChecks style={uiIcon} aria-hidden="true" />,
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
