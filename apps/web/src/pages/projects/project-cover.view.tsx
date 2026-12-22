import { useEffect, useEffectEvent, useRef, type CSSProperties } from "react";
import type { FilesAddress } from "@corbits-builder/schemas/artifact";
import { SizedFrame, sizesFor } from "@corbits-builder/plugin-ui/design-size";
import { PageFrame } from "@corbits-builder/plugin-ui/page-frame";
import { wording } from "../../config.ts";
import styles from "./project-cover.module.css";

// A tile a screen's height away says it is near, so its mockup is there by the time it scrolls in.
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

export type ProjectCoverViewProps = {
  pattern: string;
  style: CSSProperties;
  /** The page to show as a still picture; null shows the pattern only. */
  mockup: FilesAddress | null;
  /** The cover has come within a screen of the viewport, which is when its mockup is worth reading. */
  onNear: () => void;
};

export function ProjectCoverView({
  pattern,
  style,
  mockup,
  onNear,
}: ProjectCoverViewProps) {
  const ref = useRef<HTMLSpanElement>(null);
  useNearView(ref, onNear);
  const page = mockup && (
    <PageFrame files={mockup} title={wording.design.frameTitle} />
  );
  const size = mockup ? sizesFor(mockup)?.[0] : undefined;
  return (
    // A still picture: inert, so it neither takes focus nor eats the click that opens the project.
    <span
      ref={ref}
      className={styles.cover}
      data-slot="project-cover"
      data-pattern={pattern}
      data-mockup={mockup === null ? undefined : ""}
      data-sized={size && ""}
      style={style}
      aria-hidden="true"
      inert
    >
      {size === undefined ? page : <SizedFrame size={size}>{page}</SizedFrame>}
    </span>
  );
}
