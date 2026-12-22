import { useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { Button, CsvTable } from "@corbits/react-ui";
import type { ScreenshotPinsProps } from "@corbits-builder/plugin-ui/comment-layer";
import { PageBounded } from "@corbits-builder/plugin-ui/page";
import {
  CommentPoint,
  type Comments,
} from "@corbits-builder/plugin-ui/comments";
import {
  COMMENT_PLACE,
  commentPlace,
  factorOfShot,
} from "@corbits-builder/plugin-ui/form-factors";
import { wording } from "../../../config.ts";
import { documentDrafts } from "../documents/comments.ts";
import { ComparisonView } from "../documents/comparison-view.tsx";
import {
  DevicePreview,
  shotRoute,
  sizedAt,
  type PreviewDevice,
  type PreviewPage,
} from "../design/device-preview.tsx";
import { versionGroup } from "../documents/version-menu.tsx";
import {
  useVersionReading,
  type LoadedDeliverable,
  type ReadVersion,
} from "../documents/version-reading.ts";
import {
  useApproveGroup,
  type DocumentApprovalControl,
} from "../documents/approve-group.ts";
import { VersionNotes } from "../documents/version-notes.tsx";
import { PaneBar, type PaneBarGroup } from "../pane-bar.tsx";
import {
  csvFile,
  fileStem,
  type PaneFile,
  shownFile,
  useFileGroup,
} from "../documents/pane-file.ts";
import type { DocumentComments } from "../documents/document-page.model.ts";
import styles from "./deliverable-block.module.css";
import { uiIconClass } from "../../../components/primitives.tsx";

export type MediaKind =
  | "html"
  | "json"
  | "prose"
  | "sheet"
  | "text"
  | "image"
  | "file";

export type ReadyDocumentProps = {
  document: LoadedDeliverable;
  approval: DocumentApprovalControl | undefined;
  comments: DocumentComments | undefined;
  fileName: { project: string; document: string };
  onReadVersion?: (version: number) => Promise<ReadVersion>;
  onViewVersion?: () => void;
};

// A draft keeps no point of its own, so its quote carries the pin's spot to the designer and back.
const PIN_QUOTE = new RegExp(
  String.raw`^Design opened at (\S+), pin at ([\d.]+)% x ([\d.]+)%${COMMENT_PLACE}$`,
);

export function designRoute(
  folder: LoadedDeliverable["files"],
  shot: string | null,
  device: PreviewDevice = "desktop",
): string {
  if (folder === undefined) return "#/";
  if (shot !== null && folder.shots?.includes(shot) === true)
    return `#/${shotRoute(shot)}`;
  const sized = sizedAt(folder.formFactors, device);
  if (sized !== undefined) return `#/${sized.factor.key}__`;
  return new URL(folder.url, "http://x").hash || "#/";
}

export function buildDesignPins({
  comments,
  folder,
  title,
  version,
  shot,
  device,
  open,
  onOpen,
}: {
  comments: DocumentComments | undefined;
  folder: LoadedDeliverable["files"];
  title: string;
  version: number;
  shot: string | null;
  device?: PreviewDevice;
  open: [string, Comments["writing"]];
  onOpen: (next: [string, Comments["writing"]]) => void;
}): ScreenshotPinsProps | undefined {
  if (comments === undefined || folder === undefined) return undefined;
  if (!/^design(_option(:.+)?)?$/.test(comments.document)) return undefined;
  const { document, drafts, onSave, onDelete } = comments;
  const route = designRoute(folder, shot, device);
  const place = commentPlace(
    factorOfShot(folder?.formFactors, route.slice("#/".length))?.factor,
    shot === null
      ? sizedAt(folder?.formFactors, device ?? "desktop")?.size
      : undefined,
  );
  const target = `${document}:v${String(version)}:${route}`;
  const saved = documentDrafts(drafts, document).flatMap((draft) => {
    const match =
      draft.version === version ? PIN_QUOTE.exec(draft.quote) : null;
    if (match?.[1] !== route) return [];
    const at = { x: Number(match[2]) / 100, y: Number(match[3]) / 100 };
    return CommentPoint.allows(at)
      ? [{ id: draft.id, target, label: title, at, text: draft.comment }]
      : [];
  });
  return {
    target,
    label: title,
    words: {
      commentOn: () => wording.preview.comment,
      pin: (number) => `${wording.comments.field} ${String(number)}`,
      comment: wording.comments.save,
      cancel: wording.action.cancel,
      remove: wording.comments.remove,
    },
    // Words begun on another version stay off this one, so they are never saved under it.
    value: { comments: saved, writing: open[0] === target ? open[1] : null },
    onChange: (next) => {
      onOpen([target, next.writing]);
      for (const { id, at, text: comment } of next.comments) {
        if (saved.some((pin) => pin.id === id && pin.text === comment))
          continue;
        const quote = `Design opened at ${route}, pin at ${(at.x * 100).toFixed(1)}% x ${(at.y * 100).toFixed(1)}%${place}`;
        onSave({ id, document, title, version, quote, occurrence: 0, comment });
      }
      for (const { id } of saved)
        if (!next.comments.some((pin) => pin.id === id)) onDelete(id);
    },
  };
}

export function mediaKind(mediaType: string, title: string): MediaKind {
  if (mediaType === "text/html") return "html";
  if (mediaType === "application/json") return "json";
  if (mediaType === "text/markdown") return "prose";
  if (mediaType === "text/plain")
    return title.toLowerCase().endsWith(".csv") ? "sheet" : "text";
  return mediaType.startsWith("image/") ? "image" : "file";
}

function NonFolderContent({
  kind,
  afterText,
  title,
}: {
  kind: MediaKind;
  afterText: string | null;
  title: string;
}) {
  if (afterText === null) return null;
  if (kind === "sheet")
    return <CsvTable text={afterText} caption={title} interactive />;
  if (kind === "json" || kind === "text")
    return <pre className={styles.raw}>{afterText}</pre>;
  if (kind === "image")
    return <img className={styles.image} src={afterText} alt={title} />;
  return (
    <div className={styles.download}>
      <Button asChild variant="outline" size="sm">
        <a href={afterText} download={title}>
          <Download className={uiIconClass} aria-hidden="true" />
          {wording.attach.open(title)}
        </a>
      </Button>
    </div>
  );
}

function DocumentHeader({
  fill,
  title,
  notes,
}: {
  fill: boolean;
  title: string;
  notes: ReactNode;
}) {
  if (fill) return <div className={styles.notes}>{notes}</div>;
  return (
    <>
      <header className={styles.header} data-slot="document-header">
        <h1 className={styles.title} title={title}>
          {title}
        </h1>
      </header>
      {notes}
    </>
  );
}

function sheetPaneFile(
  folder: LoadedDeliverable["files"],
  kind: MediaKind,
  afterText: string | null,
  fileName: { project: string; document: string },
  title: string,
  viewing: number,
): PaneFile | null {
  if (folder !== undefined || kind !== "sheet" || afterText === null)
    return null;
  const stem = fileStem(
    fileName.project,
    fileName.document.replace(/\.csv$/i, ""),
    `v${String(viewing)}`,
  );
  return shownFile(
    csvFile(stem, afterText),
    { name: title, version: viewing },
    wording.paneFile.downloadSheet,
    wording.paneFile.shareSheet,
  );
}

function buildReadyBarGroups(params: {
  approveGroup: ReturnType<typeof useApproveGroup>;
  fileGroup: ReturnType<typeof useFileGroup>;
  document: LoadedDeliverable;
  reading: ReturnType<typeof useVersionReading>;
  folder: LoadedDeliverable["files"];
  kind: MediaKind;
  comparing: boolean;
}): PaneBarGroup[] {
  const {
    approveGroup,
    fileGroup,
    document,
    reading,
    folder,
    kind,
    comparing,
  } = params;
  const canCompare =
    folder === undefined &&
    reading.predecessor !== null &&
    !comparing &&
    kind !== "image" &&
    kind !== "file";
  const downloadGroup =
    folder === undefined
      ? fileGroup
      : [
          {
            id: "download",
            label: wording.paneFile.downloadFolder,
            icon: <Download className={uiIconClass} aria-hidden="true" />,
            href: folder.download,
          },
        ];
  return [
    approveGroup,
    versionGroup({
      versions: document.versions,
      viewing: reading.viewing,
      pending: reading.pendingVersion !== null,
      canCompare,
      onView: reading.selectVersion,
      onComparePrevious: reading.comparePrevious,
    }),
    downloadGroup,
  ];
}

function ReadyDocumentReading({
  folder,
  title,
  device,
  onDevice,
  shot,
  onShotChange,
  barGroups,
  pins,
  kind,
  afterText,
  comparing,
  beforeText,
  compareWith,
  viewing,
  onStopComparing,
}: {
  folder: LoadedDeliverable["files"];
  title: string;
  device: PreviewDevice;
  onDevice: (device: PreviewDevice) => void;
  shot: string | null;
  onShotChange: (shot: string | null) => void;
  barGroups: PaneBarGroup[];
  pins: ScreenshotPinsProps | undefined;
  kind: MediaKind;
  afterText: string | null;
  comparing: boolean;
  beforeText: string | null;
  compareWith: number | null;
  viewing: number;
  onStopComparing: () => void;
}) {
  const fill = folder !== undefined || kind === "sheet";
  const previewPage: PreviewPage | null =
    folder !== undefined
      ? { files: folder, title }
      : kind === "html" && afterText !== null
        ? { html: afterText, title }
        : null;
  const reading = (
    <div
      className={styles.reading}
      data-slot="document-reading"
      data-fill={fill ? "" : undefined}
    >
      {previewPage !== null ? (
        <DevicePreview
          page={previewPage}
          device={device}
          onDevice={onDevice}
          trailing={barGroups}
          pins={pins}
          fill={folder !== undefined}
          shot={shot}
          onShotChange={onShotChange}
        />
      ) : (
        <NonFolderContent kind={kind} afterText={afterText} title={title} />
      )}
      {comparing &&
      beforeText !== null &&
      afterText !== null &&
      compareWith !== null ? (
        <ComparisonView
          before={beforeText}
          after={afterText}
          beforeVersion={compareWith}
          afterVersion={viewing}
          prose={false}
          onClose={onStopComparing}
        />
      ) : null}
    </div>
  );
  return fill ? <PageBounded>{reading}</PageBounded> : reading;
}

export function ReadyDocument(props: ReadyDocumentProps) {
  const { document, fileName, onReadVersion } = props;
  const reading = useVersionReading({
    document,
    onReadVersion,
    onViewVersion: props.onViewVersion,
  });
  const { mode, viewing, shown, afterText, beforeText, compareWith } = reading;
  const [device, setDevice] = useState<PreviewDevice>("desktop");
  const [shot, setShot] = useState<string | null>(null);
  const [openPin, setOpenPin] = useState<[string, Comments["writing"]]>([
    "",
    null,
  ]);
  const viewed = document.versions.find((item) => item.version === viewing);
  const title = viewed?.title ?? document.title;
  const kind = mediaKind(viewed?.mediaType ?? document.mediaType, title);
  const folder = shown?.files;
  const pins = buildDesignPins({
    comments: props.comments,
    folder,
    title,
    version: viewing,
    shot,
    device,
    open: openPin,
    onOpen: setOpenPin,
  });
  const comparing =
    folder === undefined &&
    mode.kind === "compare" &&
    beforeText !== null &&
    afterText !== null;
  const approveGroup = useApproveGroup(
    props.approval,
    viewing,
    document.version,
  );
  const fileGroup = useFileGroup(
    sheetPaneFile(folder, kind, afterText, fileName, title, viewing),
  );
  const barGroups = buildReadyBarGroups({
    approveGroup,
    fileGroup,
    document,
    reading,
    folder,
    kind,
    comparing,
  });
  const fill = folder !== undefined || kind === "sheet";
  const visual = folder !== undefined || kind === "html";
  const notes = (
    <VersionNotes
      viewing={viewing}
      newest={document.version}
      reading={reading.pendingVersion}
      readError={reading.readError}
      historyError={document.historyError}
      readingForComparison={
        mode.kind === "compare" && beforeText === null ? mode.baseline : null
      }
      pill={fill}
    />
  );

  return (
    <div className={styles.body} data-slot="deliverable-body">
      <DocumentHeader fill={fill} title={title} notes={notes} />
      <ReadyDocumentReading
        folder={folder}
        title={title}
        device={device}
        onDevice={setDevice}
        shot={shot}
        onShotChange={setShot}
        barGroups={barGroups}
        pins={pins}
        kind={kind}
        afterText={afterText}
        comparing={comparing}
        beforeText={beforeText}
        compareWith={compareWith}
        viewing={viewing}
        onStopComparing={reading.stopComparing}
      />
      {visual ? null : (
        <PaneBar label={wording.documentBar} groups={barGroups} floating />
      )}
    </div>
  );
}
