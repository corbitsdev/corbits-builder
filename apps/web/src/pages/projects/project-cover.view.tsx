import { useEffect, useEffectEvent, useRef, type CSSProperties } from "react";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { wording } from "../../config.ts";
import type { ProjectCover } from "./project-cover.types.ts";
import styles from "./project-cover.module.css";

// A tile a screen's height away says it is near, so its cover is there by the time it scrolls in.
const AHEAD = "100%";

/** Calls `onNear` once the element has come within a screen of the viewport. */
function useNearView(
  ref: React.RefObject<HTMLElement | null>,
  onNear: () => void,
): void {
  const near = useEffectEvent(onNear);
  useEffect(() => {
    const node = ref.current;
    if (node === null) return;
    if (typeof IntersectionObserver === "undefined") {
      near();
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return;
        observer.disconnect();
        near();
      },
      { rootMargin: AHEAD },
    );
    observer.observe(node);
    return () => observer.disconnect();
  }, [ref]);
}

/** The first letter or digit of a title, past any quote, bracket or emoji it opens with. */
const initialOf = (title: string) =>
  /[\p{L}\p{N}]/u.exec(title)?.[0].toUpperCase() ?? "";

function CoverPicture({
  cover,
  title,
  tint,
}: Pick<ProjectCoverViewProps, "cover" | "title" | "tint">) {
  switch (cover.kind) {
    case "reading":
      return null;
    case "mockup":
      return (
        <PageFrame files={cover.files} title={wording.design.frameTitle} />
      );
    case "document":
      return (
        <span className={styles.sheet}>
          <span className={styles.sheetTitle}>{cover.title}</span>
          <span className={styles.sheetLine} />
          <span className={styles.sheetLine} />
          <span className={styles.sheetLine} />
          <span className={styles.sheetLine} />
          <span className={styles.sheetLine} />
        </span>
      );
    case "nothing":
      return (
        <span
          className={styles.monogram}
          style={{ "--cover-tint": tint } as CSSProperties}
        >
          {initialOf(title)}
        </span>
      );
  }
}

export type ProjectCoverViewProps = {
  cover: ProjectCover;
  /** The project's title, whose initial stands in where there is nothing to show. */
  title: string;
  /** The colour that initial is drawn in and on, as a CSS value. */
  tint: string;
  /** The cover has come within a screen of the viewport, which is when it is worth reading. */
  onNear: () => void;
};

export function ProjectCoverView({
  cover,
  title,
  tint,
  onNear,
}: ProjectCoverViewProps) {
  const ref = useRef<HTMLSpanElement>(null);
  useNearView(ref, onNear);
  return (
    // A still picture: inert, so it neither takes focus nor eats the click that opens the project.
    <span
      ref={ref}
      className={styles.cover}
      data-slot="project-cover"
      aria-hidden="true"
      inert
    >
      <CoverPicture cover={cover} title={title} tint={tint} />
    </span>
  );
}
