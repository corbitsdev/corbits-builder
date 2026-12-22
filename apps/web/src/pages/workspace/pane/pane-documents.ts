import type { ProjectArtifact } from "../../../api/types.ts";
import {
  isApproved,
  isApprovedOnce,
  isDocumentKind,
} from "@corbits-builder/schemas/artifact";
import { inShort } from "@corbits-builder/schemas/in-short";
import { wording } from "../../../config.ts";
import { formFactorsOf, isSettledOption } from "../design/design-concept.ts";
import type { DeliverableState } from "./deliverable-block.tsx";
import type { ShownDocument } from "@corbits-builder/plugin-ui/screen";
import type { SeenVersions } from "./seen-versions.ts";

/** A filed document as the pane shows it. */
export type PaneDocument = {
  /** Names its pane: the document's kind, or an attached file's own id. */
  id: string;
  title: string;
  /** Where it stands, in words: drafted at a version, or approved at one. */
  status: string;
  /** The person approved it. */
  approved: boolean;
  /** Its current version is one this viewer has not opened. */
  unread: boolean;
  /** A document the person can approve as they read it, with the version approved and when. */
  approval?: {
    approvedVersion: number | undefined;
    approvedAt: string | undefined;
    once: boolean;
  };
};

// Attached files share one kind, as can other filed things (a design's options), but each is its
// own tab, so the pane names it by its artifact.
const MATERIAL = "material";

const ownTab = (item: ProjectArtifact) => `${item.kind}:${item.artifactId}`;

/** The name of a document's tab. */
export const documentLabel = (item: PaneDocument) =>
  wording.documentTab[item.id] ?? item.title;

/** The filed artifacts as the pane names them, each sharing its kind by its own artifact. */
export function paneArtifacts(
  artifacts: readonly ProjectArtifact[],
): ProjectArtifact[] {
  // The coder's filed app source is the resume point for a later coder, not a document to read.
  // An approved design supersedes its form factor's options filed at or before it; newer options stay visible for redesigns.
  const visible = artifacts.filter(
    (item) =>
      item.kind !== "app" &&
      !(item.kind === "design_option" && isSettledOption(item, artifacts)),
  );
  const shared = (kind: string) =>
    kind === MATERIAL ||
    visible.filter((item) => item.kind === kind).length > 1;
  // Two form factors' designs in one look share a title, so each says which it is for.
  const titled = (item: ProjectArtifact) =>
    (item.kind === "design" || item.kind === "design_option") &&
    visible.some(
      (other) =>
        other.kind === item.kind &&
        other.title === item.title &&
        other.artifactId !== item.artifactId,
    )
      ? `${item.title} (${formFactorsOf(item).join(", ").replaceAll("-", " ")})`
      : item.title;
  return visible.map((item) =>
    shared(item.kind)
      ? { ...item, kind: ownTab(item), title: titled(item) }
      : item,
  );
}

/** A pane artifact as it was filed, so it reads the document loaded under its own kind. */
export function filedArtifact(item: ProjectArtifact): ProjectArtifact {
  const suffix = `:${item.artifactId}`;
  return item.kind.endsWith(suffix)
    ? { ...item, kind: item.kind.slice(0, -suffix.length) }
    : item;
}

/**
 * A filed artifact as its tab shows it, at its newest version, unread while this viewer has not
 * opened that version.
 */
export function paneDocument(
  item: ProjectArtifact,
  seen: SeenVersions,
): PaneDocument {
  const filed = filedArtifact(item);
  const approved = isApproved(filed);
  const doc: PaneDocument = {
    id: item.kind,
    title: item.title,
    status:
      approved && item.approvedVersion !== undefined
        ? wording.documentStatus.approved(item.approvedVersion)
        : wording.documentStatus.drafted(item.version),
    approved,
    unread: seen[item.artifactId] !== item.version,
  };
  if (isDocumentKind(filed.kind)) {
    doc.approval = {
      approvedVersion: item.approvedVersion,
      approvedAt: item.approvedAt,
      once: isApprovedOnce(filed.kind),
    };
  }
  return doc;
}

/** A filed document as an approval lists it, with its In short section once its body has loaded. */
export function shownDocument(
  item: ProjectArtifact,
  state: DeliverableState | undefined,
): ShownDocument {
  const summary =
    state?.status === "ready" && state.document.mediaType === "text/markdown"
      ? inShort(state.document.content)
      : undefined;
  return summary === undefined ? item : { ...item, summary };
}
