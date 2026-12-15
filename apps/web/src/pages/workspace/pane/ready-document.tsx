import { useRef, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { Button, CsvTable } from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import { ComparisonView } from "../documents/comparison-view.tsx";
import { useDesignComments } from "../design/design-comments.model.ts";
import {
  DevicePreview,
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

export type MediaKind =
  | "html"
  | "json"
  | "prose"
  | "sheet"
  | "text"
  | "image"
  | "file";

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
      <Button asChild>
        <a href={afterText} download={title}>
          <Download size={16} aria-hidden="true" />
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
            icon: <Download size={16} aria-hidden="true" />,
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

export type ReadyDocumentProps = {
  document: LoadedDeliverable;
  approval: DocumentApprovalControl | undefined;
  comments: DocumentComments | undefined;
  updating: boolean;
  fileName: { project: string; document: string };
  changesOpen: boolean;
  onToggleChanges: () => void;
  onReadVersion?: (version: number) => Promise<ReadVersion>;
  onViewVersion?: () => void;
};

function ReadyDocumentReading({
  folder,
  title,
  device,
  onDevice,
  barGroups,
  stageRef,
  designComments,
  updating,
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
  barGroups: PaneBarGroup[];
  stageRef: React.RefObject<HTMLDivElement | null>;
  designComments: ReturnType<typeof useDesignComments>;
  updating: boolean;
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
  return (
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
          stageRef={stageRef}
          designComments={designComments}
          updating={updating}
          fill={folder !== undefined}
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
}

export function ReadyDocument(props: ReadyDocumentProps) {
  const { document, fileName, changesOpen, onToggleChanges, onReadVersion } =
    props;
  const reading = useVersionReading({
    document,
    changesOpen,
    onToggleChanges,
    onReadVersion,
    onViewVersion: props.onViewVersion,
  });
  const { viewing, shown, afterText, beforeText, compareWith } = reading;
  const [device, setDevice] = useState<PreviewDevice>("desktop");
  const stageRef = useRef<HTMLDivElement>(null);
  const viewed = document.versions.find((item) => item.version === viewing);
  const title = viewed?.title ?? document.title;
  const kind = mediaKind(viewed?.mediaType ?? document.mediaType, title);
  const folder = shown?.files;
  const designComments = useDesignComments({
    comments: folder === undefined ? undefined : props.comments,
    title,
    version: viewing,
    stageRef,
  });
  const comparing =
    folder === undefined &&
    changesOpen &&
    compareWith !== null &&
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
        changesOpen && compareWith !== null && beforeText === null
          ? compareWith
          : null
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
        barGroups={barGroups}
        stageRef={stageRef}
        designComments={designComments}
        updating={props.updating}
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
