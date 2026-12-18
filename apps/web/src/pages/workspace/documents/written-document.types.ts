import type { PaneBarGroup } from "../pane-bar.tsx";
import type { PageComments } from "./page-comments.tsx";
import type { VersionNotesProps } from "./version-notes.tsx";

/**
 * What the page reads: the version's text, that version set against an earlier one, or nothing yet
 * while its text is read, which the version notes say.
 */
export type WrittenBody =
  | { kind: "reading" }
  | {
      kind: "text";
      /** The document's Markdown, its own title lifted onto the page. */
      source: string;
      /** Pictures the text places, by the path it names them with. */
      images?: ReadonlyMap<string, string> | undefined;
    }
  | {
      kind: "comparison";
      before: string;
      after: string;
      beforeVersion: number;
      afterVersion: number;
      /** Pictures referenced by either compared version, by the path it names them with. */
      images?: ReadonlyMap<string, string> | undefined;
      onClose: () => void;
    };

export type WrittenDocumentViewProps = {
  title: string;
  /** Download and Share, for the version read. */
  files: PaneBarGroup;
  /** Lines about the version being read; absent for a document without versions. */
  notes?: VersionNotesProps | undefined;
  body: WrittenBody;
  /** The person's comments on this document; absent where it takes none. */
  comments?: PageComments | undefined;
};
