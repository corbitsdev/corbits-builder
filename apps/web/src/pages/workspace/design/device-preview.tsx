import { Button } from "@corbits/react-ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import {
  Layers,
  Maximize2,
  MessageSquarePlus,
  Monitor,
  Shield,
  Smartphone,
} from "lucide-react";
import { useState, type ReactNode, type Ref } from "react";
import type { FilesAddress } from "@corbits-builder/schemas/artifact";
import {
  ScreenshotPins,
  type ScreenshotPinsProps,
} from "@corbits-builder/plugin-ui/comment-layer";
import type { Comments } from "@corbits-builder/plugin-ui/comments";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { wording } from "../../../config.ts";
import { PaneBar, type PaneBarGroup } from "../pane-bar.tsx";
import styles from "./device-preview.module.css";

export type PreviewDevice = "desktop" | "phone";

/** The running app at its own origin, a filed folder's page, or a standalone HTML document. */
export type PreviewPage =
  | { app: string; title: string; revision?: number | undefined }
  | { files: FilesAddress; title: string }
  | { html: string; title: string };

type PreviewPermissions = {
  media: boolean;
  location: boolean;
  clipboard: boolean;
};

const DEFAULT_PERMISSIONS: PreviewPermissions = {
  media: false,
  location: false,
  clipboard: false,
};

const EMPTY_FAILED: ReadonlySet<string> = new Set();

export function shotRoute(shot: string): string {
  if (shot.startsWith(".shots/") && shot.endsWith(".png"))
    return shot.slice(".shots/".length, -".png".length);
  return shot;
}

function shotLabel(shot: string): string {
  return shotRoute(shot).replaceAll("/", " · ");
}

export function didSavePin(before: Comments, after: Comments): boolean {
  if (after.writing !== null) return false;
  if (after.comments.length > before.comments.length) return true;
  if (before.writing?.kind !== "open") return false;
  return after.comments.some((item) => {
    const previous = before.comments.find((pin) => pin.id === item.id);
    return previous !== undefined && previous.text !== item.text;
  });
}

function allowPolicyFor(permissions: PreviewPermissions): string {
  const allowed = ["fullscreen"];
  if (permissions.media) allowed.push("camera", "microphone");
  if (permissions.location) allowed.push("geolocation");
  if (permissions.clipboard) allowed.push("clipboard-read", "clipboard-write");
  return allowed.join("; ");
}

/**
 * The running app at the origin the server serves it on, which is never the workspace's own, so the
 * app keeps its own storage and requests while it cannot reach the workspace or its session.
 */
function AppFrame({
  src,
  title,
  allow,
  revision,
}: {
  src: string;
  title: string;
  allow: string;
  revision?: number | undefined;
}) {
  return (
    <iframe
      key={`${allow}:${String(revision ?? 0)}`}
      className={styles.frame}
      data-slot="app-frame"
      title={title}
      sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-modals allow-downloads"
      allow={allow}
      src={src}
    />
  );
}

function Page({ page, allow }: { page: PreviewPage; allow: string }) {
  if ("app" in page)
    return (
      <AppFrame
        src={page.app}
        title={page.title}
        allow={allow}
        revision={page.revision}
      />
    );
  if ("files" in page)
    return <PageFrame files={page.files} title={page.title} />;
  return <PageFrame html={page.html} title={page.title} />;
}

function Stage({
  page,
  allow,
  pins,
  placing,
  shot,
  onShotError,
  slot,
}: {
  page: PreviewPage;
  allow: string;
  pins: ScreenshotPinsProps | undefined;
  placing: boolean;
  shot: string | null;
  onShotError: (shot: string) => void;
  slot?: string;
}) {
  if (shot !== null && "files" in page) {
    const img = (
      <div className={styles.shotStage} data-slot="preview-shot-stage">
        <img
          src={page.files.url + shot}
          alt={shotLabel(shot)}
          onError={() => onShotError(shot)}
        />
      </div>
    );
    return (
      <div className={styles.stage} data-slot={slot}>
        <div
          className={styles.shotScroll}
          data-placing={placing ? "" : undefined}
          role={placing ? "group" : undefined}
          aria-label={placing ? wording.preview.commentHint : undefined}
        >
          {pins === undefined ? (
            img
          ) : (
            <ScreenshotPins {...pins} disabled={!placing}>
              {img}
            </ScreenshotPins>
          )}
        </div>
      </div>
    );
  }
  return (
    <div className={styles.stage} data-slot={slot}>
      <Page page={page} allow={allow} />
      {/* Beside the page, not around it, so placing a pin never reloads the frame. */}
      {pins !== undefined && (
        <div
          className={styles.pins}
          data-placing={placing ? "" : undefined}
          role={placing ? "group" : undefined}
          aria-label={placing ? wording.preview.commentHint : undefined}
        >
          <ScreenshotPins {...pins} disabled={!placing} />
        </div>
      )}
    </div>
  );
}

function previewBarGroups(params: {
  device: PreviewDevice;
  onDevice: (device: PreviewDevice) => void;
  shots: readonly string[];
  shownShot: string | null;
  onSelectShot: (shot: string | null) => void;
  placing: boolean;
  onPlacing: (() => void) | undefined;
  onPermissions: (() => void) | undefined;
  hasGrantedPermissions: boolean;
  onExpand: () => void;
  trailing: readonly PaneBarGroup[];
}): PaneBarGroup[] {
  const {
    device,
    onDevice,
    shots,
    shownShot,
    onSelectShot,
    placing,
    onPlacing,
    onPermissions,
    hasGrantedPermissions,
    onExpand,
    trailing,
  } = params;
  const routeGroup: PaneBarGroup =
    shots.length === 0
      ? []
      : [
          {
            id: "screens",
            label: wording.preview.screens,
            icon: <Layers size={16} aria-hidden="true" />,
            row: [
              {
                id: "live",
                label: wording.preview.live,
                text: wording.preview.live,
                active: shownShot === null,
                onSelect: () => onSelectShot(null),
              },
              ...shots.map((shot) => {
                const label = shotLabel(shot);
                return {
                  id: shot,
                  label,
                  text: label,
                  active: shownShot === shot,
                  onSelect: () => onSelectShot(shot),
                };
              }),
            ],
          },
        ];
  const commentGroup: PaneBarGroup =
    onPlacing === undefined
      ? []
      : [
          {
            id: "comment-preview",
            label: wording.preview.comment,
            icon: <MessageSquarePlus size={16} aria-hidden="true" />,
            active: placing,
            onSelect: onPlacing,
          },
        ];
  const permissionGroup: PaneBarGroup =
    onPermissions === undefined
      ? []
      : [
          {
            id: "permissions",
            label: wording.preview.permissions,
            icon: <Shield size={16} aria-hidden="true" />,
            active: hasGrantedPermissions,
            onSelect: onPermissions,
          },
        ];
  return [
    [
      {
        id: "desktop",
        label: wording.preview.desktop,
        icon: <Monitor size={16} aria-hidden="true" />,
        active: device === "desktop",
        onSelect: () => onDevice("desktop"),
      },
      {
        id: "phone",
        label: wording.preview.phone,
        icon: <Smartphone size={16} aria-hidden="true" />,
        active: device === "phone",
        onSelect: () => onDevice("phone"),
      },
    ],
    routeGroup,
    commentGroup,
    permissionGroup,
    [
      {
        id: "expand",
        label: wording.preview.expand,
        icon: <Maximize2 size={16} aria-hidden="true" />,
        onSelect: onExpand,
      },
    ],
    ...trailing,
  ];
}

export function DevicePreview({
  page,
  device,
  onDevice,
  trailing = [],
  popover,
  popoverRef,
  onFold,
  fill = false,
  pins,
  shot,
  onShotChange,
}: {
  page: PreviewPage;
  device: PreviewDevice;
  onDevice: (device: PreviewDevice) => void;
  /** Pane bar groups after the preview's own (versions, downloads, tips). */
  trailing?: readonly PaneBarGroup[];
  /** A panel a bar action opens, anchored to the bar so it moves with it. */
  popover?: ReactNode;
  popoverRef?: Ref<HTMLDivElement> | undefined;
  /** Runs when the floating bar is folded away. */
  onFold?: (() => void) | undefined;
  /** Fills its container edge to edge, without the bezel's border, as a pane's whole page. */
  fill?: boolean;
  /** Comment pins on the page; comment mode places and edits them. */
  pins?: ScreenshotPinsProps | undefined;
  /** Selected `.shots/` path when viewing a route screenshot; null shows the live frame. */
  shot?: string | null | undefined;
  onShotChange?: ((shot: string | null) => void) | undefined;
}) {
  const [expanded, setExpanded] = useState(false);
  const [placing, setPlacing] = useState(false);
  const [autoShot, setAutoShot] = useState(false);
  const [uncontrolledShot, setUncontrolledShot] = useState<string | null>(null);
  const [failedShots, setFailedShots] =
    useState<ReadonlySet<string>>(EMPTY_FAILED);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [permissions, setPermissions] =
    useState<PreviewPermissions>(DEFAULT_PERMISSIONS);
  const isLiveApp = "app" in page;
  const allow = allowPolicyFor(permissions);
  const hasGrantedPermissions =
    permissions.media || permissions.location || permissions.clipboard;
  const fileUrl = "files" in page ? page.files.url : "";
  const availableShots =
    "files" in page && page.files.shots?.length
      ? page.files.shots.filter((item) => !failedShots.has(fileUrl + item))
      : [];
  const hasShots = availableShots.length > 0;
  const selectedShot = shot !== undefined ? shot : uncontrolledShot;
  const pickedShot =
    hasShots && selectedShot !== null && availableShots.includes(selectedShot)
      ? selectedShot
      : null;
  const shownShot = hasShots
    ? (pickedShot ?? (placing ? (availableShots[0] ?? null) : null))
    : null;

  const selectShot = (next: string | null) => {
    if (shot === undefined) setUncontrolledShot(next);
    onShotChange?.(next);
  };

  const handleSelectShot = (next: string | null) => {
    setAutoShot(false);
    if (next === null) setPlacing(false);
    selectShot(next);
  };

  const handleShotError = (failed: string) => {
    const key = fileUrl + failed;
    setFailedShots((current) =>
      current.has(key) ? current : new Set(current).add(key),
    );
    if (selectedShot === failed) {
      setAutoShot(false);
      selectShot(null);
    }
  };

  const togglePlacing = () => {
    if (placing) {
      if (autoShot && (pins?.value.comments.length ?? 0) === 0)
        selectShot(null);
      setAutoShot(false);
      setPlacing(false);
      return;
    }
    if (hasShots && pickedShot === null) {
      selectShot(availableShots[0] ?? null);
      setAutoShot(true);
    }
    setPlacing(true);
  };

  const wrappedPins: ScreenshotPinsProps | undefined =
    pins === undefined
      ? undefined
      : {
          ...pins,
          onChange: (next) => {
            pins.onChange?.(next);
            if (didSavePin(pins.value, next)) {
              setAutoShot(false);
              setPlacing(false);
            }
          },
        };

  return (
    <figure
      className={styles.preview}
      data-slot="device-preview"
      data-device={device}
      data-fill={fill ? "" : undefined}
      data-expanded={expanded ? "" : undefined}
      aria-label={wording.preview.device}
    >
      <div className={styles.bezel}>
        <Stage
          page={page}
          allow={allow}
          pins={wrappedPins}
          placing={placing && !expanded}
          shot={shownShot}
          onShotError={handleShotError}
          slot="preview-stage"
        />
      </div>
      <PaneBar
        label={wording.preview.actions}
        floating
        onFold={onFold}
        popover={popover}
        popoverRef={popoverRef}
        groups={previewBarGroups({
          device,
          onDevice,
          shots: availableShots,
          shownShot,
          onSelectShot: handleSelectShot,
          placing,
          onPlacing: pins === undefined ? undefined : togglePlacing,
          onPermissions: isLiveApp ? () => setPermissionsOpen(true) : undefined,
          hasGrantedPermissions,
          onExpand: () => setExpanded(true),
          trailing,
        })}
      />
      <Dialog open={permissionsOpen} onOpenChange={setPermissionsOpen}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{wording.preview.permissionsTitle}</DialogTitle>
            <DialogDescription>
              {wording.preview.permissionsLead}
            </DialogDescription>
          </DialogHeader>
          <div className="flex flex-col gap-3 pt-1">
            {(
              [
                ["media", wording.preview.permissionMedia],
                ["location", wording.preview.permissionLocation],
                ["clipboard", wording.preview.permissionClipboard],
              ] as const
            ).map(([key, label]) => (
              <div
                key={key}
                className="flex items-center justify-between gap-3 text-sm"
              >
                <span>{label}</span>
                <Button
                  type="button"
                  size="sm"
                  variant={permissions[key] ? "primary" : "outline"}
                  aria-pressed={permissions[key]}
                  onClick={() =>
                    setPermissions((prev) => ({ ...prev, [key]: !prev[key] }))
                  }
                >
                  {permissions[key]
                    ? wording.preview.permissionAllowed
                    : wording.preview.permissionBlocked}
                </Button>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className={styles.expanded}>
          <DialogHeader>
            <DialogTitle>{wording.preview.expandedTitle}</DialogTitle>
          </DialogHeader>
          <div className={styles.bezel} data-device={device}>
            <Stage
              page={page}
              allow={allow}
              pins={wrappedPins}
              placing={placing}
              shot={shownShot}
              onShotError={handleShotError}
            />
          </div>
        </DialogContent>
      </Dialog>
    </figure>
  );
}
