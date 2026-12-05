import { wording } from "../../../config.ts";
import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Download } from "lucide-react";
import { Button, CsvTable, ShimmerText } from "@corbits/react-ui";
import { DESIGN_MEDIA_TYPE, parseBundle } from "../design/design-bundle.ts";
import {
  DesignPreviewView,
  planPage,
  type DesignPart,
} from "../design/design-preview.view.tsx";
import { ComparisonView } from "../documents/comparison-view.tsx";
import {
  DevicePreview,
  type PreviewDevice,
} from "../design/device-preview.tsx";
import type { RetainedVersion } from "../documents/document-versions.ts";
import { versionGroup } from "../documents/version-menu.tsx";
import {
  useVersionReading,
  type LoadedDeliverable,
  type ReadVersion,
} from "../documents/version-reading.ts";
import {
  useApproveGroup,
  type DocumentApprovalControl,
} from "./approve-group.ts";
import { VersionNotes } from "../documents/version-notes.tsx";
import { PaneBar } from "../pane-bar.tsx";
import {
  csvFile,
  fileStem,
  type PaneFile,
  shownFile,
  useFileGroup,
  ZIP_TYPE,
  zipFile,
} from "../documents/pane-file.ts";
import type { ApproachChoice } from "../documents/approach-choice.ts";
import type { TweakPanelProps } from "../design/mockup-tweaks.view.tsx";
import type {
  DocumentComments,
  DocumentPageProps,
} from "../documents/document-page.model.ts";
import { Fault, InlineNote } from "../../../components.jsx";
import styles from "./deliverable-block.module.css";

export type { RetainedVersion };

export type DeliverableState =
  | { status: "loading" }
  | { status: "error"; message: string; retryable: boolean }
  | { status: "ready"; document: LoadedDeliverable };

/** A spreadsheet or a written document's page fills its pane edge to edge, as a mockup does. */
export const fillsPane = (
  state: DeliverableState | undefined,
  designPart: DesignPart = "mockup",
) =>
  state?.status === "ready" &&
  (writtenPage(state.document, designPart) !== null ||
    mediaKind(state.document.mediaType, state.document.title) === "sheet");

/** The parts of a document that read the hub for themselves, which whoever draws it fills. */
export type DeliverableSlots = {
  /** The look panel a design mockup's bar opens over it. */
  tweakPanel: (panel: TweakPanelProps) => ReactNode;
  /** A written document's printed page, which reads the versions it is asked for. */
  writtenDocument: (page: DocumentPageProps) => ReactNode;
};

function mediaKind(
  mediaType: string,
  title: string,
): "html" | "design" | "json" | "prose" | "sheet" | "text" | "image" | "file" {
  if (mediaType === "text/html") return "html";
  if (mediaType === DESIGN_MEDIA_TYPE) return "design";
  if (mediaType === "application/json") return "json";
  if (mediaType === "text/markdown") return "prose";
  // A material is titled with its file name; a CSV that is not UTF-8 is a data: URL, so it stays a file.
  if (mediaType === "text/plain")
    return title.toLowerCase().endsWith(".csv") ? "sheet" : "text";
  return mediaType.startsWith("image/") ? "image" : "file";
}

const designPlan = (content: string) => parseBundle(content)?.["DESIGN.md"];

/**
 * A Markdown document, or a design's written plan out of its bundle, as the printed page reads it,
 * so every written document opens on the same page. With it comes how to turn any of its versions
 * into that text. Null for anything that opens in the pane's own view.
 */
function writtenPage(document: LoadedDeliverable, designPart: DesignPart) {
  const kind = mediaKind(document.mediaType, document.title);
  if (kind === "prose") return { document, text: (content: string) => content };
  if (kind !== "design" || designPart !== "plan") return null;
  const plan = designPlan(document.content);
  if (plan === undefined) return null;
  const text = (content: string, version: number) => {
    const each = designPlan(content);
    // Thrown, it is the version's read error, which the page's notes show.
    if (each === undefined) throw new Error(wording.versions.noPlan(version));
    return planPage(each);
  };
  const beforePlan =
    document.before === null ? undefined : designPlan(document.before.content);
  return {
    document: {
      ...document,
      mediaType: "text/markdown",
      content: planPage(plan),
      // An earlier version with no plan is not offered to compare with.
      before:
        document.before === null || beforePlan === undefined
          ? null
          : { ...document.before, content: planPage(beforePlan) },
      versions: document.versions.map((version) => ({
        ...version,
        mediaType: "text/markdown",
      })),
    },
    text,
  };
}

export function DeliverableBody({
  state,
  designPart = "mockup",
  fileName,
  changesOpen,
  onToggleChanges,
  onRetry,
  onReadVersion,
  onViewVersion,
  approachChoice,
  approval,
  tweakPanel,
  writtenDocument,
  comments,
}: DeliverableSlots & {
  state: DeliverableState | undefined;
  /** The project's comment drafts and this document's place among them, for a written page. */
  comments?: DocumentComments | undefined;
  /** Approving the document being read; absent where it cannot be approved here. */
  approval?: DocumentApprovalControl | undefined;
  designPart?: DesignPart;
  /** The project and the tab's name, which name the file the pane downloads and shares. */
  fileName: { project: string; document: string };
  changesOpen: boolean;
  onToggleChanges: () => void;
  onRetry?: (() => void) | undefined;
  onReadVersion?: (version: number) => Promise<ReadVersion>;
  /** The person chose a version to read, which holds this document in the pane. */
  onViewVersion?: () => void;
  /** The person's pick of a filed approach, and how to make it. */
  approachChoice?: ApproachChoice;
}) {
  if (state === undefined)
    return <InlineNote>{wording.documentPane.nothing}</InlineNote>;
  if (state.status === "loading") {
    return (
      <div
        className={styles.loading}
        data-slot="document-loading"
        role="status"
      >
        <ShimmerText>{wording.documentPane.reading}</ShimmerText>
      </div>
    );
  }
  if (state.status === "error")
    return <Fault onRetry={onRetry}>{state.message}</Fault>;
  const key = `${state.document.sha256}:${String(state.document.version)}:${state.document.content}`;
  const page = writtenPage(state.document, designPart);
  if (page !== null)
    return (
      <Fragment key={key}>
        {writtenDocument({
          project: fileName.project,
          name: fileName.document,
          document: page.document,
          changesOpen,
          onToggleChanges,
          onReadVersion:
            onReadVersion &&
            (async (version) => {
              const read = await onReadVersion(version);
              return { ...read, content: page.text(read.content, version) };
            }),
          onViewVersion,
          approachChoice,
          comments,
        })}
      </Fragment>
    );
  return (
    <ReadyDocument
      key={key}
      document={state.document}
      designPart={designPart}
      fileName={fileName}
      changesOpen={changesOpen}
      onToggleChanges={onToggleChanges}
      {...(onReadVersion === undefined ? {} : { onReadVersion })}
      {...(onViewVersion === undefined ? {} : { onViewVersion })}
      approval={approval}
      tweakPanel={tweakPanel}
    />
  );
}

function ReadyDocument({
  document,
  designPart,
  fileName,
  changesOpen,
  onToggleChanges,
  onReadVersion,
  onViewVersion,
  approval,
  tweakPanel,
}: Omit<DeliverableSlots, "writtenDocument"> & {
  document: LoadedDeliverable;
  approval: DocumentApprovalControl | undefined;
  designPart: DesignPart;
  fileName: { project: string; document: string };
  changesOpen: boolean;
  onToggleChanges: () => void;
  onReadVersion?: (version: number) => Promise<ReadVersion>;
  onViewVersion?: () => void;
}) {
  const {
    viewing,
    afterText,
    beforeText,
    compareWith,
    predecessor,
    pendingVersion,
    readError,
    selectVersion,
    comparePrevious,
    stopComparing,
  } = useVersionReading({
    document,
    changesOpen,
    onToggleChanges,
    onReadVersion,
    onViewVersion,
  });
  const [device, setDevice] = useState<PreviewDevice>("desktop");
  const viewed = document.versions.find((item) => item.version === viewing);
  const mediaType = viewed?.mediaType ?? document.mediaType;
  const title = viewed?.title ?? document.title;
  const kind = mediaKind(mediaType, title);
  const comparing =
    changesOpen &&
    compareWith !== null &&
    beforeText !== null &&
    afterText !== null;
  const comparison =
    comparing && compareWith !== null ? (
      <ComparisonView
        before={beforeText}
        after={afterText}
        beforeVersion={compareWith}
        afterVersion={viewing}
        prose={false}
        onClose={stopComparing}
      />
    ) : null;
  const stem = fileStem(
    fileName.project,
    kind === "sheet"
      ? fileName.document.replace(/\.csv$/i, "")
      : fileName.document,
    `v${String(viewing)}`,
  );
  const design = useMemo(() => {
    if (kind === "design" && afterText !== null) return parseBundle(afterText);
    return null;
  }, [kind, afterText]);
  const named = { name: title, version: viewing };
  const sourceFile = (): PaneFile | null => {
    if (design !== null && designPart === "mockup")
      return {
        type: ZIP_TYPE,
        download: wording.paneFile.downloadDesign,
        share: wording.paneFile.shareDesign,
        key: `${stem}.zip`,
        prepare: "shown",
        build: async () => ({
          file: await zipFile(stem, design),
          note: wording.paneFile.downloaded(title, viewing),
        }),
      };
    if (kind === "sheet" && afterText !== null)
      return shownFile(
        csvFile(stem, afterText),
        named,
        wording.paneFile.downloadSheet,
        wording.paneFile.shareSheet,
      );
    return null;
  };
  const files = useFileGroup(sourceFile());
  const approveGroup = useApproveGroup(approval, viewing, document.version);
  const barGroups = [
    approveGroup,
    versionGroup({
      versions: document.versions,
      viewing,
      pending: pendingVersion !== null,
      canCompare:
        predecessor !== null &&
        !comparing &&
        kind !== "image" &&
        kind !== "file",
      onView: selectVersion,
      onComparePrevious: comparePrevious,
    }),
    files,
  ];
  // A mockup or spreadsheet fills the pane edge to edge: its tab names it, and its notes float over the page.
  const fill =
    (kind === "design" && designPart === "mockup") || kind === "sheet";
  const visual =
    kind === "html" || (kind === "design" && designPart === "mockup");
  const readingView = () => {
    // Nothing while the version on show is read; its notes say so.
    if (afterText === null) return null;
    if (kind === "html")
      return (
        <DevicePreview
          html={afterText}
          device={device}
          onDevice={setDevice}
          trailing={barGroups}
        />
      );
    if (kind === "design")
      return (
        <DesignPreviewView
          files={design}
          part={designPart}
          device={device}
          onDevice={setDevice}
          trailing={barGroups}
          fill={fill}
          tweakPanel={tweakPanel}
        />
      );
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
  };
  const notes = (
    <VersionNotes
      viewing={viewing}
      newest={document.version}
      reading={pendingVersion}
      readError={readError}
      historyError={document.historyError}
      readingForComparison={
        changesOpen && compareWith !== null && beforeText === null
          ? compareWith
          : null
      }
      pill={fill}
    />
  );

  const renderDocumentHeader = () => {
    if (fill) {
      return <div className={styles.notes}>{notes}</div>;
    }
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
  };

  return (
    <div className={styles.body} data-slot="deliverable-body">
      {renderDocumentHeader()}
      <div
        className={styles.reading}
        data-slot="document-reading"
        data-fill={fill ? "" : undefined}
      >
        {readingView()}
        {comparison}
      </div>
      {visual ? null : (
        <PaneBar label={wording.documentBar} groups={barGroups} floating />
      )}
    </div>
  );
}
