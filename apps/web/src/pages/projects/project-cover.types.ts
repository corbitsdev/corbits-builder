import type { FilesAddress } from "@corbits-builder/schemas/artifact";

/** What a project's cover has to draw. */
export type ProjectCover =
  /** What the project holds is not known yet, so the cover promises neither a page nor a letter. */
  | { kind: "reading" }
  /** Its design's first page, as a still picture. */
  | { kind: "mockup"; files: FilesAddress }
  /** Its newest document, by title. */
  | { kind: "document"; title: string }
  /** Nothing to show, so the cover is the project's own initial. */
  | { kind: "nothing" };
