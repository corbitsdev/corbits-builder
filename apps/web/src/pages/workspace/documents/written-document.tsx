import {
  useDocumentPage,
  type DocumentPageProps,
} from "./document-page.model.ts";
import { WrittenDocumentView } from "./written-document.view.tsx";

export function WrittenDocument(props: DocumentPageProps) {
  return <WrittenDocumentView {...useDocumentPage(props)} />;
}
