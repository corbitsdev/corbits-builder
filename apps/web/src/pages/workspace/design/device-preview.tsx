import { Switch } from "@corbits/react-ui";
import {
  Dialog,
  DialogBody,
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
import { useId, useState, type ReactNode, type Ref } from "react";
import type {
  DesignSize,
  FilesAddress,
} from "@corbits-builder/schemas/artifact";
import {
  ScreenshotPins,
  type ScreenshotPinsProps,
} from "@corbits-builder/plugin-ui/comment-layer";
import type { Comments } from "@corbits-builder/plugin-ui/comments";
import {
  SizedFrame,
  SizeIcon,
  sizesOf,
} from "@corbits-builder/plugin-ui/design-size";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { wording } from "../../../config.ts";
import { PaneBar, type PaneBarGroup } from "../pane-bar.tsx";
import styles from "./device-preview.module.css";
import { uiIconClass } from "../../../components/primitives.tsx";

/** A size's name: one of the design's own, or desktop or phone for a page that saves no sizes. */
export type PreviewDevice = string;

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
  size,
  allow,
  pins,
  placing,
  shot,
  onShotError,
  slot,
}: {
  page: PreviewPage;
  size: DesignSize | undefined;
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
    const pictureStyle =
      size === undefined
        ? undefined
        : {
            // Not stretched along the stage, or a watch's picture would fill it.
            flex: "none",
            width: `min(100%, ${String(size.width)}px)`,
            marginInline: "auto",
          };
    return (
      <div className={styles.stage} data-slot={slot}>
        <div
          className={styles.shotScroll}
          style={pictureStyle}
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
      <SizedFrame size={size}>
        <Page page={page} allow={allow} />
      </SizedFrame>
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
  sizes: readonly DesignSize[] | undefined;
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
    sizes,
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
            icon: <Layers className={uiIconClass} aria-hidden="true" />,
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
            icon: (
              <MessageSquarePlus className={uiIconClass} aria-hidden="true" />
            ),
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
            icon: <Shield className={uiIconClass} aria-hidden="true" />,
            active: hasGrantedPermissions,
            onSelect: onPermissions,
          },
        ];
  const sizeGroup: PaneBarGroup | undefined = sizes?.map((size) => ({
    id: `size-${size.name}`,
    label: wording.preview.size(size.name),
    icon: <SizeIcon size={size} className={uiIconClass} />,
    active: device === size.name,
    onSelect: () => onDevice(size.name),
  }));
  return [
    sizeGroup ?? [
      {
        id: "desktop",
        label: wording.preview.desktop,
        icon: <Monitor className={uiIconClass} aria-hidden="true" />,
        active: device === "desktop",
        onSelect: () => onDevice("desktop"),
      },
      {
        id: "phone",
        label: wording.preview.phone,
        icon: <Smartphone className={uiIconClass} aria-hidden="true" />,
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
        icon: <Maximize2 className={uiIconClass} aria-hidden="true" />,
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
  shot = null,
  onShotChange,
}: {
  page: PreviewPage;
  /** The size the person picked, if any. */
  device: PreviewDevice | undefined;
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
  const [failedShots, setFailedShots] =
    useState<ReadonlySet<string>>(EMPTY_FAILED);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const permissionsId = useId();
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
  const [firstShot = null] = availableShots;
  const pickedShot =
    shot !== null && availableShots.includes(shot) ? shot : null;
  const shownShot = pickedShot ?? (placing ? firstShot : null);
  // A screenshot has nothing to click through to, so it always takes comments.
  const commenting = pins !== undefined && (placing || shownShot !== null);

  // Pictures are taken at the first size; the live page takes the size the person picked.
  const sizes = "files" in page ? sizesOf(page.files) : undefined;
  const pickedSize =
    shownShot === null ? sizes?.find(({ name }) => name === device) : undefined;
  const size = pickedSize ?? sizes?.[0];
  const shownDevice = size?.name ?? device ?? "desktop";

  // There is no picture at another size, so the live page shows it instead.
  const handleDevice = (next: PreviewDevice) => {
    onDevice(next);
    if (shownShot !== null && size !== undefined && next !== size.name)
      handleSelectShot(null);
  };

  const handleSelectShot = (next: string | null) => {
    if (next === null) setPlacing(false);
    onShotChange?.(next);
  };

  const handleShotError = (failed: string) => {
    const key = fileUrl + failed;
    setFailedShots((current) =>
      current.has(key) ? current : new Set(current).add(key),
    );
    if (shownShot === failed) handleSelectShot(null);
  };

  const togglePlacing = () => {
    if (commenting) {
      handleSelectShot(null);
      return;
    }
    if (firstShot !== null) onShotChange?.(firstShot);
    setPlacing(true);
  };

  const wrappedPins: ScreenshotPinsProps | undefined =
    pins === undefined
      ? undefined
      : {
          ...pins,
          onChange: (next) => {
            pins.onChange?.(next);
            if (didSavePin(pins.value, next)) setPlacing(false);
          },
        };

  return (
    <figure
      className={styles.preview}
      data-slot="device-preview"
      data-device={size === undefined ? shownDevice : undefined}
      data-fill={fill ? "" : undefined}
      data-expanded={expanded ? "" : undefined}
      aria-label={wording.preview.device}
    >
      <div className={styles.bezel}>
        <Stage
          page={page}
          size={size}
          allow={allow}
          pins={wrappedPins}
          placing={commenting && !expanded}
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
          sizes: sizes && (sizes.length > 1 ? sizes : []),
          device: shownDevice,
          onDevice: handleDevice,
          shots: availableShots,
          shownShot,
          onSelectShot: handleSelectShot,
          placing: commenting,
          onPlacing: pins === undefined ? undefined : togglePlacing,
          onPermissions: isLiveApp ? () => setPermissionsOpen(true) : undefined,
          hasGrantedPermissions,
          onExpand: () => setExpanded(true),
          trailing,
        })}
      />
      <Dialog open={permissionsOpen} onOpenChange={setPermissionsOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{wording.preview.permissionsTitle}</DialogTitle>
            <DialogDescription>
              {wording.preview.permissionsLead}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <ul className={styles.permissions}>
              {(
                [
                  ["media", wording.preview.permissionMedia],
                  ["location", wording.preview.permissionLocation],
                  ["clipboard", wording.preview.permissionClipboard],
                ] as const
              ).map(([key, label]) => (
                <li key={key}>
                  <label
                    className={styles.permission}
                    htmlFor={`${permissionsId}-${key}`}
                  >
                    {label}
                    <Switch
                      id={`${permissionsId}-${key}`}
                      checked={permissions[key]}
                      onCheckedChange={(on) =>
                        setPermissions((prev) => ({ ...prev, [key]: on }))
                      }
                    />
                  </label>
                </li>
              ))}
            </ul>
          </DialogBody>
        </DialogContent>
      </Dialog>
      <Dialog open={expanded} onOpenChange={setExpanded}>
        <DialogContent className={styles.expanded}>
          <DialogHeader>
            <DialogTitle>{wording.preview.expandedTitle}</DialogTitle>
          </DialogHeader>
          <div
            className={styles.bezel}
            data-device={size === undefined ? shownDevice : undefined}
          >
            <Stage
              page={page}
              size={size}
              allow={allow}
              pins={wrappedPins}
              placing={commenting}
              shot={shownShot}
              onShotError={handleShotError}
            />
          </div>
        </DialogContent>
      </Dialog>
    </figure>
  );
}
