import { clsx } from "clsx";
import { Button } from "@corbits/react-ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import {
  Maximize2,
  MessageSquarePlus,
  Monitor,
  Shield,
  Smartphone,
} from "lucide-react";
import {
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
  type Ref,
} from "react";
import type { FilesAddress } from "@corbits-builder/schemas/artifact";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { WorkingText } from "../../../components/primitives.tsx";
import { wording } from "../../../config.ts";
import { CommentCard } from "../comment-card.tsx";
import { PaneBar, type PaneBarGroup } from "../pane-bar.tsx";
import type { DesignCommentLayer } from "./design-comments.model.ts";
import styles from "./device-preview.module.css";

export type PreviewDevice = "desktop" | "phone";

/** The running app at its own origin, a filed folder's page, or a standalone HTML document. */
export type PreviewPage =
  | { app: string; title: string }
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
}: {
  src: string;
  title: string;
  allow: string;
}) {
  return (
    <iframe
      key={allow}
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
    return <AppFrame src={page.app} title={page.title} allow={allow} />;
  if ("files" in page)
    return <PageFrame files={page.files} title={page.title} />;
  return <PageFrame html={page.html} title={page.title} />;
}

const POPOVER_EDGE_PX = 12;
const POPOVER_PIN_GAP_PX = 12;
const POPOVER_DOCK_THRESHOLD_PX = 440;

type PopoverPlacement =
  | { docked: "bottom" | "top" }
  | { docked: null; left: number; top: number };

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(Math.max(min, max), value));
}

function computePopoverPlacement(args: {
  device: PreviewDevice;
  stageWidth: number;
  stageHeight: number;
  cardWidth: number;
  cardHeight: number;
  xPct: number;
  yPct: number;
}): PopoverPlacement {
  const { device, stageWidth, stageHeight, cardWidth, cardHeight, xPct, yPct } =
    args;
  if (
    device === "phone" ||
    stageWidth <
      Math.max(POPOVER_DOCK_THRESHOLD_PX, cardWidth + 2 * POPOVER_EDGE_PX)
  ) {
    return { docked: yPct > 70 ? "top" : "bottom" };
  }
  const pinX = (xPct / 100) * stageWidth;
  const pinY = (yPct / 100) * stageHeight;
  const rightX = pinX + POPOVER_PIN_GAP_PX;
  const leftX = pinX - POPOVER_PIN_GAP_PX - cardWidth;
  const preferredX =
    rightX + cardWidth <= stageWidth - POPOVER_EDGE_PX
      ? rightX
      : leftX >= POPOVER_EDGE_PX
        ? leftX
        : pinX - cardWidth / 2;
  const belowY = pinY + POPOVER_PIN_GAP_PX;
  const aboveY = pinY - POPOVER_PIN_GAP_PX - cardHeight;
  const preferredY =
    belowY + cardHeight <= stageHeight - POPOVER_EDGE_PX
      ? belowY
      : aboveY >= POPOVER_EDGE_PX
        ? aboveY
        : pinY - cardHeight / 2;
  return {
    docked: null,
    left: clamp(
      preferredX,
      POPOVER_EDGE_PX,
      stageWidth - cardWidth - POPOVER_EDGE_PX,
    ),
    top: clamp(
      preferredY,
      POPOVER_EDGE_PX,
      stageHeight - cardHeight - POPOVER_EDGE_PX,
    ),
  };
}

function PendingCommentPopover({
  device,
  pending,
  onSave,
  onCancel,
}: {
  device: PreviewDevice;
  pending: NonNullable<DesignCommentLayer["pending"]>;
  onSave: (comment: string) => void;
  onCancel: () => void;
}) {
  const popoverRef = useRef<HTMLDivElement>(null);
  const [placement, setPlacement] = useState<PopoverPlacement>({
    docked: device === "phone" ? (pending.yPct > 70 ? "top" : "bottom") : null,
    left: POPOVER_EDGE_PX,
    top: POPOVER_EDGE_PX,
  });

  useLayoutEffect(() => {
    const popover = popoverRef.current;
    const stage = popover?.parentElement;
    if (!popover || !stage) return;
    const measure = () => {
      setPlacement(
        computePopoverPlacement({
          device,
          stageWidth: stage.clientWidth,
          stageHeight: stage.clientHeight,
          cardWidth: popover.offsetWidth,
          cardHeight: popover.offsetHeight,
          xPct: pending.xPct,
          yPct: pending.yPct,
        }),
      );
    };
    measure();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    observer.observe(popover);
    return () => observer.disconnect();
  }, [device, pending.xPct, pending.yPct]);

  const style: CSSProperties | undefined =
    placement.docked === null
      ? {
          left: `${String(placement.left)}px`,
          top: `${String(placement.top)}px`,
        }
      : undefined;

  return (
    <div
      ref={popoverRef}
      className={clsx(
        styles.commentPopover,
        placement.docked === "bottom" && styles.commentDockedBottom,
        placement.docked === "top" && styles.commentDockedTop,
      )}
      data-slot="design-comment-popover"
      style={style}
    >
      <CommentCard
        state="writing"
        comment=""
        onSave={onSave}
        onCancel={onCancel}
      />
    </div>
  );
}

function DesignCommentOverlay({
  device,
  designComments,
}: {
  device: PreviewDevice;
  designComments: DesignCommentLayer | undefined;
}) {
  if (designComments === undefined) return null;
  const pending = designComments.pending;
  return (
    <>
      {designComments.commenting ? (
        <div
          className={styles.commentOverlay}
          data-slot="design-comment-overlay"
          aria-label={wording.preview.commentHint}
          onClick={designComments.onPickPoint}
        />
      ) : null}
      {pending !== null ? (
        <>
          <span
            className={styles.pin}
            aria-hidden="true"
            style={{
              left: `${String(pending.xPct)}%`,
              top: `${String(pending.yPct)}%`,
            }}
          />
          <PendingCommentPopover
            device={device}
            pending={pending}
            onSave={designComments.onSavePending}
            onCancel={designComments.onCancelPending}
          />
        </>
      ) : null}
    </>
  );
}

function previewBarGroups(params: {
  device: PreviewDevice;
  onDevice: (device: PreviewDevice) => void;
  designComments: DesignCommentLayer | undefined;
  onPermissions: (() => void) | undefined;
  hasGrantedPermissions: boolean;
  onExpand: () => void;
  trailing: readonly PaneBarGroup[];
}): PaneBarGroup[] {
  const {
    device,
    onDevice,
    designComments,
    onPermissions,
    hasGrantedPermissions,
    onExpand,
    trailing,
  } = params;
  const commentGroup: PaneBarGroup =
    designComments === undefined
      ? []
      : [
          {
            id: "comment-preview",
            label: wording.preview.comment,
            icon: <MessageSquarePlus size={16} aria-hidden="true" />,
            active: designComments.commenting,
            onSelect: designComments.onToggleCommenting,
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
  stageRef,
  designComments,
  updating = false,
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
  /** Stage element ref used for background hit-testing when dropping design comments. */
  stageRef?: Ref<HTMLDivElement> | undefined;
  /** Optional click-anywhere comment layer for design previews. */
  designComments?: DesignCommentLayer | undefined;
  /** Shows an in-progress banner while a submitted design change is running. */
  updating?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const [permissionsOpen, setPermissionsOpen] = useState(false);
  const [permissions, setPermissions] =
    useState<PreviewPermissions>(DEFAULT_PERMISSIONS);
  const isLiveApp = "app" in page;
  const allow = allowPolicyFor(permissions);
  const hasGrantedPermissions =
    permissions.media || permissions.location || permissions.clipboard;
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
        <div ref={stageRef} className={styles.stage} data-slot="preview-stage">
          <Page page={page} allow={allow} />
          <DesignCommentOverlay
            device={device}
            designComments={designComments}
          />
          {updating ? (
            <div
              className={styles.updatingBanner}
              data-slot="design-updating"
              role="status"
            >
              <WorkingText>{wording.preview.updating}</WorkingText>
            </div>
          ) : null}
        </div>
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
          designComments,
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
            <div className={styles.stage}>
              <Page page={page} allow={allow} />
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </figure>
  );
}
