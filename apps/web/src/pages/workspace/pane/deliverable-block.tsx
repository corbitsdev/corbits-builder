import { Fragment, type ReactNode } from "react";
import { ShimmerText } from "@corbits/react-ui";
import { wording } from "../../../config.ts";
import type { RetainedVersion } from "../documents/document-versions.ts";
import type {
  LoadedDeliverable,
  ReadVersion,
} from "../documents/version-reading.ts";
import type { DocumentApprovalControl } from "../documents/approve-group.ts";
import type {
  DocumentComments,
  DocumentPageProps,
} from "../documents/document-page.model.ts";
import { Fault, InlineNote } from "../../../components/primitives.tsx";
import { mediaKind, ReadyDocument } from "./ready-document.tsx";
import styles from "./deliverable-block.module.css";

export type { RetainedVersion };

export type DeliverableState =
  | { status: "loading" }
  | { status: "error"; message: string; retryable: boolean }
  | { status: "ready"; document: LoadedDeliverable };

/** A folder's page, a spreadsheet or a written document's page fills its pane edge to edge. */
export const fillsPane = (state: DeliverableState | undefined) =>
  state?.status === "ready" &&
  (state.document.files !== undefined ||
    writtenPage(state.document) !== null ||
    mediaKind(state.document.mediaType, state.document.title) === "sheet");

/** The parts of a document that read the server for themselves, which whoever draws it fills. */
export type DeliverableSlots = {
  /** A written document's printed page, which reads the versions it is asked for. */
  writtenDocument: (page: DocumentPageProps) => ReactNode;
};

/**
 * A Markdown document as the printed page reads it, so every written document opens on the same
 * page. Null for a folder or anything else that opens in the pane's own view.
 */
function writtenPage(document: LoadedDeliverable) {
  if (document.files !== undefined) return null;
  if (mediaKind(document.mediaType, document.title) !== "prose") return null;
  return document;
}

export type DeliverableBodyProps = DeliverableSlots & {
  state: DeliverableState | undefined;
  comments?: DocumentComments | undefined;
  updating?: boolean;
  approval?: DocumentApprovalControl | undefined;
  fileName: { project: string; document: string };
  changesOpen: boolean;
  onToggleChanges: () => void;
  onRetry?: (() => void) | undefined;
  onReadVersion?: (version: number) => Promise<ReadVersion>;
  onViewVersion?: () => void;
};

export function DeliverableBody({
  state,
  fileName,
  changesOpen,
  onToggleChanges,
  onRetry,
  onReadVersion,
  onViewVersion,
  approval,
  writtenDocument,
  comments,
  updating = false,
}: DeliverableBodyProps) {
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
  const page = writtenPage(state.document);
  if (page !== null)
    return (
      <Fragment key={key}>
        {writtenDocument({
          project: fileName.project,
          name: fileName.document,
          document: page,
          changesOpen,
          onToggleChanges,
          onReadVersion,
          onViewVersion,
          comments,
          approval,
        })}
      </Fragment>
    );
  return (
    <ReadyDocument
      key={key}
      document={state.document}
      fileName={fileName}
      changesOpen={changesOpen}
      onToggleChanges={onToggleChanges}
      {...(onReadVersion === undefined ? {} : { onReadVersion })}
      {...(onViewVersion === undefined ? {} : { onViewVersion })}
      approval={approval}
      comments={comments}
      updating={updating}
    />
  );
}
