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
  DesignFormFactor,
  FilesAddress,
  FormFactorSize,
} from "@corbits-builder/schemas/artifact";
import {
  ScreenshotPins,
  type ScreenshotPinsProps,
} from "@corbits-builder/plugin-ui/comment-layer";
import type { Comments } from "@corbits-builder/plugin-ui/comments";
import {
  DeviceRow,
  DeviceStage,
  LivePage,
} from "@corbits-builder/plugin-ui/device";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import {
  factorOfShot,
  sizeText,
  spoken,
} from "@corbits-builder/plugin-ui/form-factors";
import { wording } from "../../../config.ts";
import { PaneBar, type PaneBarGroup } from "../pane-bar.tsx";
import styles from "./device-preview.module.css";
import { uiIconClass } from "../../../components/primitives.tsx";

/** Desktop or phone width, or a form factor of the design at one of its sizes. */
export type PreviewDevice =
  | "desktop"
  | "phone"
  | `${string} ${number}x${number}`;

type FormFactors = readonly DesignFormFactor[];

type SizedFormFactor = { factor: DesignFormFactor; size: FormFactorSize };

const sizedDevice = ({ factor, size }: SizedFormFactor): PreviewDevice =>
  `${factor.key} ${size.width}x${size.height}`;

const sizedFormFactors = (formFactors: FormFactors): SizedFormFactor[] =>
  formFactors.flatMap((factor) =>
    factor.sizes.map((size) => ({ factor, size })),
  );

/**
 * The form factor and size the preview stands at: the one picked, or the only form factor's first.
 * With several and none picked, they all stand side by side.
 */
export function sizedAt(
  formFactors: FormFactors | undefined,
  device: PreviewDevice,
): SizedFormFactor | undefined {
  if (formFactors === undefined) return undefined;
  const all = sizedFormFactors(formFactors);
  return (
    all.find((item) => sizedDevice(item) === device) ??
    (formFactors.length === 1 ? all[0] : undefined)
  );
}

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

function shotLabel(shot: string, formFactors?: FormFactors): string {
  const at = factorOfShot(formFactors, shot);
  if (at === undefined) return shotRoute(shot).replaceAll("/", " · ");
  return [at.factor.label, ...at.route.split("/").map(spoken)].join(" · ");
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

/** The control a design for form factors has in place of the desktop and phone switch: its own sizes. */
function sizeGroup(
  formFactors: FormFactors,
  shown: SizedFormFactor | undefined,
  onDevice: (device: PreviewDevice) => void,
): PaneBarGroup {
  const sizes = sizedFormFactors(formFactors).map((item) => {
    const label = `${item.factor.label} · ${sizeText(item.size)}`;
    const id = sizedDevice(item);
    return {
      id,
      label,
      text: label,
      active: shown !== undefined && sizedDevice(shown) === id,
      onSelect: () => onDevice(id),
    };
  });
  return [
    {
      id: "sizes",
      label: wording.preview.sizes,
      icon: <Monitor className={uiIconClass} aria-hidden="true" />,
      row:
        formFactors.length === 1
          ? sizes
          : [
              {
                id: "every",
                label: wording.preview.everySize,
                text: wording.preview.everySize,
                active: shown === undefined,
                onSelect: () => onDevice("desktop"),
              },
              ...sizes,
            ],
    },
  ];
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
  sized,
  onShotError,
  slot,
}: {
  page: PreviewPage;
  allow: string;
  pins: ScreenshotPinsProps | undefined;
  placing: boolean;
  shot: string | null;
  sized: SizedFormFactor | undefined;
  onShotError: (shot: string) => void;
  slot?: string;
}) {
  if (shot !== null && "files" in page) {
    const picture = (
      <img
        src={page.files.url + shot}
        alt={shotLabel(shot, page.files.formFactors)}
        onError={() => onShotError(shot)}
      />
    );
    const placingProps = {
      "data-placing": placing ? "" : undefined,
      role: placing ? "group" : undefined,
      "aria-label": placing ? wording.preview.commentHint : undefined,
    };
    if (sized !== undefined)
      return (
        <div className={styles.stage} data-slot={slot}>
          <DeviceStage {...sized}>
            <div {...placingProps}>
              {pins === undefined ? (
                picture
              ) : (
                <ScreenshotPins {...pins} disabled={!placing}>
                  {picture}
                </ScreenshotPins>
              )}
            </div>
          </DeviceStage>
        </div>
      );
    const img = (
      <div className={styles.shotStage} data-slot="preview-shot-stage">
        {picture}
      </div>
    );
    return (
      <div className={styles.stage} data-slot={slot}>
        <div className={styles.shotScroll} {...placingProps}>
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
  // Beside the page, not around it, so placing a pin never reloads the frame.
  const pinLayer = pins !== undefined && (
    <div
      className={styles.pins}
      data-placing={placing ? "" : undefined}
      role={placing ? "group" : undefined}
      aria-label={placing ? wording.preview.commentHint : undefined}
    >
      <ScreenshotPins {...pins} disabled={!placing} />
    </div>
  );
  return (
    <div className={styles.stage} data-slot={slot}>
      {sized !== undefined && "files" in page ? (
        <DeviceStage {...sized}>
          <LivePage files={page.files} {...sized} />
          {pinLayer}
        </DeviceStage>
      ) : "files" in page && page.files.formFactors !== undefined ? (
        <>
          <DeviceRow files={page.files} formFactors={page.files.formFactors} />
          {pinLayer}
        </>
      ) : (
        <>
          <Page page={page} allow={allow} />
          {pinLayer}
        </>
      )}
    </div>
  );
}

function previewBarGroups(params: {
  formFactors: FormFactors | undefined;
  sized: SizedFormFactor | undefined;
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
    formFactors,
    sized,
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
                const label = shotLabel(shot, formFactors);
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
  const deviceGroup: PaneBarGroup =
    formFactors !== undefined
      ? sizeGroup(formFactors, sized, (next) => {
          onSelectShot(null);
          onDevice(next);
        })
      : [
          {
            id: "desktop",
            label: wording.preview.desktop,
            icon: <Monitor className={uiIconClass} aria-hidden="true" />,
            active: device !== "phone",
            onSelect: () => onDevice("desktop"),
          },
          {
            id: "phone",
            label: wording.preview.phone,
            icon: <Smartphone className={uiIconClass} aria-hidden="true" />,
            active: device === "phone",
            onSelect: () => onDevice("phone"),
          },
        ];
  return [
    deviceGroup,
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
  const formFactors = "files" in page ? page.files.formFactors : undefined;
  const picked = sizedAt(formFactors, device);
  // A design for form factors stands on devices of its own sizes, so the frame keeps its full width.
  const deviceWidth = formFactors === undefined ? device : "desktop";
  const [firstShot = null] =
    picked === undefined
      ? availableShots
      : availableShots.filter((item) => factorOfShot([picked.factor], item));
  const pickedShot =
    shot !== null && availableShots.includes(shot) ? shot : null;
  const shownShot = pickedShot ?? (placing ? firstShot : null);
  // A picture is its own form factor's, at the first size, whatever size was picked before it.
  const shotFormFactor = factorOfShot(formFactors, shownShot ?? "")?.factor;
  const [shotSize] = shotFormFactor?.sizes ?? [];
  const sized =
    shotFormFactor !== undefined && shotSize !== undefined
      ? { factor: shotFormFactor, size: shotSize }
      : picked;
  // A screenshot has nothing to click through to, so it always takes comments.
  const commenting = pins !== undefined && (placing || shownShot !== null);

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
      data-device={deviceWidth}
      data-fill={fill ? "" : undefined}
      data-expanded={expanded ? "" : undefined}
      aria-label={wording.preview.device}
    >
      <div className={styles.bezel}>
        <Stage
          page={page}
          allow={allow}
          pins={wrappedPins}
          placing={commenting && !expanded}
          shot={shownShot}
          sized={sized}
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
          formFactors,
          sized,
          device,
          onDevice,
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
          <div className={styles.bezel} data-device={deviceWidth}>
            <Stage
              page={page}
              allow={allow}
              pins={wrappedPins}
              placing={commenting}
              shot={shownShot}
              sized={sized}
              onShotError={handleShotError}
            />
          </div>
        </DialogContent>
      </Dialog>
    </figure>
  );
}
