import {
  useApproveGroup,
  type DocumentApprovalControl,
} from "./approve-group.ts";
import { documentDrafts, type CommentDraft } from "./comments.ts";
import type { PageComments } from "./page-comments.tsx";
import {
  documentFile,
  fileStem,
  markdownFile,
  useFileGroup,
} from "./pane-file.ts";
import { splitLeadingHeading } from "./reading-selection.ts";
import type { versionGroup } from "./version-menu.tsx";
import {
  useVersionReading,
  type VersionReadingInput,
} from "./version-reading.ts";
import type { WrittenDocumentViewProps } from "./written-document.types.ts";

export type DocumentPageProps = VersionReadingInput & {
  /** The project's name, which names the file the page gives away. */
  project: string;
  /** The document's name as the pane gives it, which names the file it gives away. */
  name: string;
  /** The project's comment drafts, and this document's place among them; absent where it takes none. */
  comments?: DocumentComments | undefined;
  /** Approval control for the current version of this document, if reviewable. */
  approval?: DocumentApprovalControl | undefined;
};

/** The comment drafts of the project the document is in, which the room keeps. */
export type ProjectComments = {
  drafts: readonly CommentDraft[];
  onSave: (draft: CommentDraft) => void;
  onDelete: (id: string) => void;
};

export type DocumentComments = ProjectComments & {
  /** The document, by the room's id for it, which stays the same across its versions. */
  document: string;
};

const newDraftId = () => `comment:${crypto.randomUUID()}`;

/**
 * The page's comments: this document's drafts, and saving one. A new comment names the version
 * read; an edit keeps the document and version its passage was quoted from, unless it moves the
 * passage.
 */
export function pageComments(
  comments: DocumentComments,
  reading: { title: string; version: number },
  newId: () => string = newDraftId,
): PageComments {
  const drafts = documentDrafts(comments.drafts, comments.document);
  return {
    drafts,
    onSave: ({ id, quote, occurrence, comment }) => {
      const was = drafts.find((draft) => draft.id === id);
      const quoted = {
        title: reading.title,
        version: reading.version,
        quote,
        occurrence,
      };
      // A passage moved while editing is quoted again from the version on show.
      const moved =
        was !== undefined &&
        (was.quote !== quote || was.occurrence !== occurrence);
      comments.onSave(
        was === undefined
          ? { id: newId(), document: comments.document, ...quoted, comment }
          : moved
            ? { ...was, ...quoted, comment }
            : { ...was, comment },
      );
    },
    onDelete: comments.onDelete,
  };
}

function buildDocumentBody(params: {
  changesOpen: boolean;
  compareWith: number | null;
  viewing: number;
  beforeText: string | null;
  afterText: string | null;
  lifted: ReturnType<typeof splitLeadingHeading> | null;
  onClose: () => void;
}): WrittenDocumentViewProps["body"] {
  const {
    changesOpen,
    compareWith,
    viewing,
    beforeText,
    afterText,
    lifted,
    onClose,
  } = params;
  // The page's title already shows the heading both versions share; a heading that changed stays
  // in the comparison so the change can be seen.
  if (
    changesOpen &&
    compareWith !== null &&
    beforeText !== null &&
    afterText !== null
  ) {
    const liftedBefore = splitLeadingHeading(beforeText);
    const sameHeading =
      lifted !== null && liftedBefore.heading === lifted.heading;
    return {
      kind: "comparison",
      before: sameHeading ? liftedBefore.body : beforeText,
      after: sameHeading ? lifted.body : afterText,
      beforeVersion: compareWith,
      afterVersion: viewing,
      onClose,
    };
  }
  return lifted === null
    ? { kind: "reading" }
    : { kind: "text", source: lifted.body };
}

export function useDocumentPage(
  { project, name, comments, approval, ...reading }: DocumentPageProps,
  versionMenu: typeof versionGroup,
): WrittenDocumentViewProps {
  const { document } = reading;
  const versions = useVersionReading(reading);
  const { viewing, afterText, beforeText, compareWith, mode } = versions;
  const changesOpen = mode.kind === "compare";
  const filed =
    document.versions.find((item) => item.version === viewing)?.title ??
    document.title;
  const approveGroup = useApproveGroup(approval, viewing, document.version);
  const files = [
    ...approveGroup,
    ...versionMenu({
      versions: document.versions,
      viewing,
      pending: versions.pendingVersion !== null,
      canCompare: versions.predecessor !== null && !changesOpen,
      onView: versions.selectVersion,
      onComparePrevious: versions.comparePrevious,
    }),
    ...useFileGroup(
      afterText === null
        ? null
        : documentFile(
            markdownFile(
              fileStem(project, name, `v${String(viewing)}`),
              afterText,
            ),
            { name: filed, version: viewing },
          ),
      true,
    ),
  ];
  const lifted = afterText === null ? null : splitLeadingHeading(afterText);

  return {
    title: lifted?.heading ?? filed,
    files,
    notes: {
      viewing,
      newest: document.version,
      reading: versions.pendingVersion,
      readError: versions.readError,
      historyError: document.historyError,
      readingForComparison:
        changesOpen && compareWith !== null && beforeText === null
          ? compareWith
          : null,
    },
    body: buildDocumentBody({
      changesOpen,
      compareWith,
      viewing,
      beforeText,
      afterText,
      lifted,
      onClose: versions.stopComparing,
    }),
    comments:
      comments === undefined
        ? undefined
        : pageComments(comments, { title: filed, version: viewing }),
  };
}
