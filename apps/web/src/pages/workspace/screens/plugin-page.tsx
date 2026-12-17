import {
  PageLayersProvider,
  type PageGround,
  type PageLayer,
  type PageLayers,
} from "@corbits-builder/plugin-ui/page";
import { useLayoutEffect, useMemo, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { dockFade } from "../dock-fade.ts";
import styles from "./plugin-page.module.css";

/** Keeps the page's last row clear of what floats along its foot, as it is of the prompt box. */
function useFootHeight(
  page: HTMLElement | null,
  foot: HTMLElement | null,
): void {
  useLayoutEffect(() => {
    if (page === null || foot === null) return;
    const measure = () =>
      page.style.setProperty(
        "--page-foot-height",
        `${String(foot.offsetHeight)}px`,
      );
    const observer = new ResizeObserver(measure);
    observer.observe(foot);
    measure();
    return () => observer.disconnect();
  }, [page, foot]);
}

/**
 * A pane surface's page in the room: the one scroller around it, and the layers it floats things
 * in, placed clear of the room's close button and prompt box. plugin-page.module.css lays it out.
 */
export function PluginPage({ children }: { children: ReactNode }) {
  const [page, setPage] = useState<HTMLDivElement | null>(null);
  const [scroll, setScroll] = useState<HTMLDivElement | null>(null);
  const [topStart, setTopStart] = useState<HTMLDivElement | null>(null);
  const [topMiddle, setTopMiddle] = useState<HTMLDivElement | null>(null);
  const [aside, setAside] = useState<HTMLDivElement | null>(null);
  const [foot, setFoot] = useState<HTMLDivElement | null>(null);
  const [footArea, setFootArea] = useState<HTMLDivElement | null>(null);
  const [ground, setGround] = useState<PageGround>();
  useFootHeight(page, footArea);
  const layers = useMemo<PageLayers>(() => {
    const at: Record<PageLayer, HTMLElement | null> = {
      topStart,
      topMiddle,
      foot,
      aside,
    };
    return {
      render: (layer, node) => {
        const element = at[layer];
        return element === null ? null : createPortal(node, element);
      },
      scroll,
      setGround,
    };
  }, [topStart, topMiddle, foot, aside, scroll]);
  return (
    <div
      ref={setPage}
      className={styles.page}
      data-slot="plugin-page"
      data-ground={ground}
    >
      <div className={styles.top} data-slot="page-top">
        <div ref={setTopStart} className={styles.topStart} />
        <div ref={setTopMiddle} className={styles.topMiddle} />
      </div>
      <div
        ref={setScroll}
        className={`${styles.scroll} ${dockFade}`}
        data-slot="page-scroll"
      >
        <PageLayersProvider value={layers}>{children}</PageLayersProvider>
      </div>
      <div className={styles.float}>
        <div ref={setFootArea} className={styles.footArea}>
          <div ref={setAside} className={styles.aside} data-slot="page-aside" />
          <div ref={setFoot} className={styles.foot} data-slot="page-foot" />
        </div>
      </div>
    </div>
  );
}
