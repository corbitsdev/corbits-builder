import { DocumentView } from "@corbits-builder/plugin-ui/markdown";
import { useMemo, useRef } from "react";
import { ComparisonView } from "./comparison-view.tsx";
import { DocumentPage } from "./document-page.tsx";
import type {
  WrittenBody,
  WrittenDocumentViewProps,
} from "./written-document.types.ts";
import { usePageComments } from "./page-comments.tsx";
import { VersionNotes } from "./version-notes.tsx";

export type { WrittenBody, WrittenDocumentViewProps };

export function WrittenDocumentView({
  title,
  files,
  notes,
  body,
  comments,
}: WrittenDocumentViewProps) {
  const textRef = useRef<HTMLDivElement>(null);
  // A comparison reads two versions at once, so nothing on it is commented.
  const page = usePageComments(
    body.kind === "text" ? comments : undefined,
    textRef,
  );
  const source = body.kind === "text" ? body.source : null;
  const images = body.kind === "text" ? body.images : undefined;
  // Dragging a handle re-renders the page on every move, but the text is unchanged, so it is not
  // parsed again.
  const prose = useMemo(
    () =>
      source === null ? null : (
        <DocumentView
          source={source}
          {...(images === undefined ? {} : { images })}
        />
      ),
    [source, images],
  );
  const text =
    body.kind === "reading" ? null : body.kind === "comparison" ? (
      <ComparisonView
        before={body.before}
        after={body.after}
        beforeVersion={body.beforeVersion}
        afterVersion={body.afterVersion}
        prose
        {...(body.images === undefined ? {} : { images: body.images })}
        onClose={body.onClose}
      />
    ) : (
      <div ref={textRef} {...page.select}>
        {prose}
      </div>
    );
  return (
    <DocumentPage
      title={title}
      files={files}
      notes={notes === undefined ? undefined : <VersionNotes {...notes} />}
      passages={page.passages}
      margin={page.margin}
      onResize={page.resize}
      onPassagePress={page.press}
    >
      {text}
    </DocumentPage>
  );
}
