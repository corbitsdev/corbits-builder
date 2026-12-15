import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type PointerEvent,
  type RefObject,
} from "react";
import {
  caretAt,
  HIGHLIGHTS,
  JUMP_SETTLE_MS,
  LANDING_SLACK,
  MARGIN_GAP,
  MARGIN_LEAD,
  measureSheetLayout,
  paint,
  same,
  sameEnds,
  samePlace,
  sectionRead,
  type MarginPassage,
  type PassageEnds,
  type PassagePlace,
} from "./document-passages.ts";

/** Tracks the currently read section as the user scrolls or jumps to headings. */
export function useDocumentScroll(
  scroller: RefObject<HTMLDivElement | null>,
  headingsRef: RefObject<HTMLElement[]>,
) {
  const [current, setCurrent] = useState<string | null>(null);
  const chosen = useRef<string | null | undefined>(undefined);
  const jumping = useRef<number | null>(null);

  const follow = () => {
    const view = scroller.current;
    if (view === null) return;
    if (chosen.current !== undefined) {
      setCurrent(chosen.current);
      return;
    }
    const frame = view.getBoundingClientRect();
    const headings = headingsRef.current;
    const top =
      frame.top + (parseFloat(getComputedStyle(view).scrollPaddingTop) || 0);
    const margin =
      headings[0] === undefined
        ? 0
        : parseFloat(getComputedStyle(headings[0]).scrollMarginTop);
    const atEnd =
      view.scrollHeight > view.clientHeight + 2 &&
      view.scrollTop + view.clientHeight >= view.scrollHeight - 2;
    setCurrent(
      sectionRead(
        headings.map((heading) => ({
          id: heading.id,
          top: heading.getBoundingClientRect().top - margin,
        })),
        top + LANDING_SLACK,
        atEnd ? frame.bottom : null,
      ),
    );
  };

  const scrollOn = () => {
    chosen.current = undefined;
    if (jumping.current !== null) window.clearTimeout(jumping.current);
    jumping.current = null;
  };
  const settleJump = () => {
    if (jumping.current !== null) window.clearTimeout(jumping.current);
    jumping.current = window.setTimeout(() => {
      jumping.current = null;
    }, JUMP_SETTLE_MS);
  };
  const openSection = (id: string) => {
    chosen.current = id;
    setCurrent(id);
    settleJump();
    headingsRef.current
      .find((heading) => heading.id === id)
      ?.scrollIntoView({ block: "start" });
  };
  const onScrollAdvance = () => {
    if (jumping.current === null) chosen.current = undefined;
    else settleJump();
    follow();
  };

  useEffect(
    () => () => {
      if (jumping.current !== null) window.clearTimeout(jumping.current);
    },
    [],
  );

  return { current, follow, scrollOn, openSection, onScrollAdvance };
}

function useTrackedPassages(passages: readonly MarginPassage[]) {
  const passageKey = JSON.stringify(
    passages.map(({ id, quote, occurrence, state }) => [
      id,
      quote,
      occurrence,
      state ?? null,
    ]),
  );
  const [tracked, setTracked] = useState(() => ({
    key: passageKey,
    items: passages,
  }));
  if (tracked.key !== passageKey) {
    setTracked({ key: passageKey, items: passages });
  }
  return tracked.items;
}

type DocumentMeasureArgs = {
  passages: readonly MarginPassage[];
  scroller: RefObject<HTMLDivElement | null>;
  sheet: RefObject<HTMLElement | null>;
  marginColumn: RefObject<HTMLDivElement | null>;
  pageColumn: RefObject<HTMLDivElement | null>;
  onMeasuredHeadings: (nodes: HTMLElement[]) => void;
};

/** Measures document headings, passage positions, handle ends, and margin roominess. */
export function useDocumentMeasure(args: DocumentMeasureArgs) {
  const {
    passages,
    scroller,
    sheet,
    marginColumn,
    pageColumn,
    onMeasuredHeadings,
  } = args;
  const ranges = useRef(new Map<string, Range>());
  const [sections, setSections] = useState<
    readonly { id: string; title: string }[]
  >([]);
  const [places, setPlaces] = useState<readonly PassagePlace[]>([]);
  const [ends, setEnds] = useState<PassageEnds | null>(null);
  const [roomy, setRoomy] = useState(true);
  const activePassages = useTrackedPassages(passages);

  const remeasure = useEffectEvent(() => {
    const paper = sheet.current;
    if (paper === null) return;
    const layout = measureSheetLayout(
      paper,
      marginColumn.current,
      pageColumn.current,
      activePassages,
    );
    paint(
      paper,
      layout.found.map((hit) => ({
        highlight: HIGHLIGHTS[hit.place.state ?? "commented"],
        range: hit.range,
      })),
    );
    ranges.current = new Map(
      layout.found.map((hit) => [hit.place.id, hit.range]),
    );
    setSections((was) =>
      same(was, layout.headings, (a, b) => a.id === b.id && a.title === b.title)
        ? was
        : layout.headings.map(({ id, title }) => ({ id, title })),
    );
    setEnds((was) => (sameEnds(was, layout.ends) ? was : layout.ends));
    setPlaces((was) =>
      same(was, layout.places, samePlace) ? was : layout.places,
    );
    setRoomy(layout.roomy);
    onMeasuredHeadings(layout.headingNodes);
  });

  useLayoutEffect(() => {
    const frame = requestAnimationFrame(() => remeasure());
    return () => cancelAnimationFrame(frame);
  }, [activePassages]);

  useEffect(() => {
    const paper = sheet.current;
    const view = scroller.current;
    if (paper === null || view === null) return;
    const resized = new ResizeObserver(() => remeasure());
    resized.observe(paper);
    resized.observe(view);
    const rewritten = new MutationObserver(() => remeasure());
    rewritten.observe(paper, {
      childList: true,
      characterData: true,
      subtree: true,
    });
    return () => {
      resized.disconnect();
      rewritten.disconnect();
      paint(paper, []);
    };
  }, [scroller, sheet]);

  return { sections, places, ends, roomy, ranges };
}

/** Paints the hover highlight for the currently pointed passage. */
export function usePointedHighlight(
  pointed: string | null,
  places: readonly PassagePlace[],
  ranges: RefObject<Map<string, Range>>,
) {
  const pointedOwner = useRef({});
  useEffect(() => {
    const owner = pointedOwner.current;
    const place = places.find((item) => item.id === pointed);
    const range = pointed === null ? undefined : ranges.current.get(pointed);
    paint(
      owner,
      place === undefined || place.state === "selected" || range === undefined
        ? []
        : [{ highlight: HIGHLIGHTS.pointed, range }],
    );
    return () => paint(owner, []);
  }, [pointed, places, ranges]);
}

/** Stacks margin items so close comments never overlap, updating on item resize. */
export function useMarginStacking(
  places: readonly PassagePlace[],
  inMargin: boolean,
  marginItems: RefObject<(HTMLDivElement | null)[]>,
) {
  useLayoutEffect(() => {
    if (!inMargin) return;
    const items = places.map((_, index) => marginItems.current[index] ?? null);
    const stack = () => {
      const heights = items.map((item) => item?.offsetHeight ?? 0);
      let floor = -Infinity;
      places.forEach((place, index) => {
        const top = Math.max(place.found ? place.top - MARGIN_LEAD : 0, floor);
        const item = items[index];
        if (item !== null && item !== undefined)
          item.style.top = `${String(top)}px`;
        floor = top + (heights[index] ?? 0) + MARGIN_GAP;
      });
    };
    stack();
    const resized = new ResizeObserver(stack);
    for (const item of items) if (item !== null) resized.observe(item);
    return () => resized.disconnect();
  }, [places, inMargin, marginItems]);
}

function attachResizeDrag(params: {
  column: HTMLDivElement;
  prose: HTMLElement;
  id: string;
  held: { node: Node; offset: number };
  lift: number;
  pointer: number;
  onResize: (id: string, range: Range) => void;
  drag: RefObject<AbortController | null>;
}) {
  const { column, prose, id, held, lift, pointer, onResize, drag } = params;
  column.dataset.resizing = "";
  drag.current?.abort();
  const listening = new AbortController();
  drag.current = listening;
  const { signal } = listening;
  window.addEventListener(
    "pointermove",
    (moved: globalThis.PointerEvent) => {
      if (moved.pointerId !== pointer) return;
      const caret = caretAt(moved.clientX, moved.clientY - lift);
      if (caret === null || !prose.contains(caret.node)) return;
      const next = document.createRange();
      next.setStart(held.node, held.offset);
      if (next.comparePoint(caret.node, caret.offset) < 0)
        next.setStart(caret.node, caret.offset);
      else next.setEnd(caret.node, caret.offset);
      if (!next.collapsed) onResize(id, next);
    },
    { signal },
  );
  const stop = (ended: globalThis.PointerEvent) => {
    if (ended.pointerId !== pointer) return;
    delete column.dataset.resizing;
    listening.abort();
  };
  window.addEventListener("pointerup", stop, { signal });
  window.addEventListener("pointercancel", stop, { signal });
}

/** Handles pointer drag on passage selection handles to widen or narrow the passage. */
export function usePassageResizeDrag(args: {
  pageColumn: RefObject<HTMLDivElement | null>;
  sheet: RefObject<HTMLElement | null>;
  ends: PassageEnds | null;
  ranges: RefObject<Map<string, Range>>;
  onResize: ((id: string, range: Range) => void) | undefined;
}) {
  const { pageColumn, sheet, ends, ranges, onResize } = args;
  const drag = useRef<AbortController>(null);
  useEffect(() => () => drag.current?.abort(), []);

  return (side: "start" | "end", event: PointerEvent) => {
    const column = pageColumn.current;
    const prose =
      sheet.current?.querySelector<HTMLElement>('[data-slot="prose"]') ?? null;
    const range = ends === null ? undefined : ranges.current.get(ends.id);
    if (
      ends === null ||
      onResize === undefined ||
      column === null ||
      prose === null ||
      range === undefined
    )
      return;
    event.preventDefault();
    const held =
      side === "start"
        ? { node: range.endContainer, offset: range.endOffset }
        : { node: range.startContainer, offset: range.startOffset };
    const line = ends[side];
    const lift =
      event.clientY -
      (column.getBoundingClientRect().top + line.y + line.height / 2);
    attachResizeDrag({
      column,
      prose,
      id: ends.id,
      held,
      lift,
      pointer: event.pointerId,
      onResize,
      drag,
    });
  };
}
