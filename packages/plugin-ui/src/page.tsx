import { Button } from "@corbits/react-ui";
import { ArrowLeft } from "lucide-react";
import {
  createContext,
  useContext,
  useLayoutEffect,
  type ReactNode,
  type RefObject,
} from "react";
import styles from "./page.module.css";

/*
 * A pane surface's page, as the host lays it out. By default it is a flow page: the host's one
 * scroller around the surface, its last row scrolling clear above the prompt box under the shared
 * fade, and focus stopping above the box. A surface draws its content and nothing of the room's.
 * What floats over the page goes in its layers, which the host places clear of the room's
 * controls: `PageTop`, `PageFoot` and `PageAside`. A page that must end at hard edges, such as a
 * live web page, is a `PageBounded`.
 */

/** A layer of the page that the host draws over it and keeps still while the page scrolls. */
export type PageLayer = "topStart" | "topMiddle" | "foot" | "aside";

/** What the page stands on: the page's own color, or the frame's gray. */
export type PageGround = "page" | "frame";

/** The host's side of the page, given to a surface through `PageLayersProvider`. */
export type PageLayers = {
  /** Draws `node` in the layer, or nothing while the layer is not there yet. */
  render: (layer: PageLayer, node: ReactNode) => ReactNode;
  /** The page's scroller; null while it is not there yet. */
  scroll: HTMLElement | null;
  /** Sets the page's ground while a surface holds one, and gives it back after. */
  setGround: (ground: PageGround | undefined) => void;
};

const PageLayersContext = createContext<PageLayers | null>(null);

export function PageLayersProvider({
  value,
  children,
}: {
  value: PageLayers | null;
  children: ReactNode;
}) {
  return (
    <PageLayersContext.Provider value={value}>
      {children}
    </PageLayersContext.Provider>
  );
}

const drawn = (node: ReactNode) =>
  node !== undefined && node !== null && node !== false;

/**
 * Outside a page the host lays out, such as a dialog or a story, a layer's content stands where
 * the surface draws it.
 */
function InLayer({
  layer,
  children,
}: {
  layer: PageLayer;
  children: ReactNode;
}) {
  const page = useContext(PageLayersContext);
  if (!drawn(children)) return null;
  return page === null ? children : page.render(layer, children);
}

/**
 * A page that ends at hard edges: from below the row the room's close button stands in to the top
 * of the prompt box, with no fade and no scrolling of its own. What it holds scrolls itself, as a
 * web page in a frame does. A surface shows nothing on the page beside it but its layers.
 */
export function PageBounded({ children }: { children: ReactNode }) {
  return (
    <div className={styles.bounded} data-page="bounded">
      {children}
    </div>
  );
}

/**
 * The page's top row, level with the room's close button: `start` across from it, such as a
 * `PageBack`, and `middle` in the row's middle, such as a step's eyebrow or the name of what is
 * open. Each part is its own layer, so a surface may draw them from different places.
 */
export function PageTop({
  start,
  middle,
}: {
  start?: ReactNode;
  middle?: ReactNode;
}) {
  const page = useContext(PageLayersContext);
  if (page === null)
    return drawn(start) || drawn(middle) ? (
      <div className={styles.top} data-slot="page-top">
        {start}
        {middle}
      </div>
    ) : null;
  return (
    <>
      <InLayer layer="topStart">{start}</InLayer>
      <InLayer layer="topMiddle">{middle}</InLayer>
    </>
  );
}

/** Floats along the page's foot, above the prompt box, centred. */
export function PageFoot({ children }: { children: ReactNode }) {
  return <InLayer layer="foot">{children}</InLayer>;
}

/**
 * Floats at the page's end edge, centred between the top row and the prompt box; on a narrow page,
 * where there is no room beside it, along the foot instead. The layer lays its children along its
 * axis, a column at the side and a row at the foot, so a child that lines up its own items the
 * same way sets `flex-direction: inherit`.
 */
export function PageAside({ children }: { children: ReactNode }) {
  return <InLayer layer="aside">{children}</InLayer>;
}

/** The way back, in the top row's start: drawn as the room's close button is. */
export function PageBack({
  label,
  onClick,
  autoFocus,
}: {
  label: string;
  onClick: () => void;
  /** For a view opened from a control on the page, whose way back takes focus as it opens. */
  autoFocus?: boolean;
}) {
  return (
    <Button
      type="button"
      size="icon"
      variant="outline"
      className={styles.back}
      aria-label={label}
      title={label}
      autoFocus={autoFocus}
      onClick={onClick}
    >
      <ArrowLeft size={16} aria-hidden="true" />
    </Button>
  );
}

/**
 * Keeps the page's scroll position in `position` while the caller is shown, and puts the page back
 * there when it is shown again: for a surface that comes back to a view, such as a list after an
 * item it opened.
 */
export function usePageScroll(position: RefObject<number>) {
  const scroll = useContext(PageLayersContext)?.scroll ?? null;
  useLayoutEffect(() => {
    if (scroll === null) return;
    scroll.scrollTo({ top: position.current });
    const keep = () => {
      position.current = scroll.scrollTop;
    };
    scroll.addEventListener("scroll", keep);
    return () => scroll.removeEventListener("scroll", keep);
  }, [scroll, position]);
}

/** Stands the page on `ground` while the surface is shown; its fade takes the same color. */
export function usePageGround(ground: PageGround) {
  const setGround = useContext(PageLayersContext)?.setGround;
  useLayoutEffect(() => {
    if (setGround === undefined) return;
    setGround(ground);
    return () => setGround(undefined);
  }, [setGround, ground]);
}
