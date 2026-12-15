export type PassageState = "selected";

/**
 * A passage something is said about, by the words it quotes from the page's text and which run of
 * them it is, counted from 0, since short words recur.
 */
export type MarginPassage = {
  id: string;
  quote: string;
  occurrence: number;
  state?: PassageState;
};

/**
 * Where a passage sits: its top, from the top of the margin, and the section it is in. A passage
 * whose words are not on the page, such as one a later version rewrote, sits at the top of the
 * margin in no section.
 */
export type PassagePlace = MarginPassage & {
  top: number;
  section: string | null;
  found: boolean;
};

/** Where one end of the passage being written about sits, from the top left of the page's column. */
export type PassageEnd = { x: number; y: number; height: number };

/** The two ends of the passage being written about, which its handles move. */
export type PassageEnds = { id: string; start: PassageEnd; end: PassageEnd };

/** How the document's writing stands, while it is not yet filed whole. */
export type PageWriting = "live" | "stopped";

export type Painted = { highlight: string; range: Range };

// A heading a jump landed on reads as reached though it rests a pixel or two short of the line.
export const LANDING_SLACK = 4;
// A jump has settled once the view has not moved for this long.
export const JUMP_SETTLE_MS = 150;
// Keys that scroll the view.
export const SCROLL_KEYS = new Set([
  "ArrowUp",
  "ArrowDown",
  "PageUp",
  "PageDown",
  "Home",
  "End",
  " ",
]);
// A margin item starts a little above its passage, so its first line sits level with it.
export const MARGIN_LEAD = 15;
export const MARGIN_GAP = 8;
// A margin item is a card at most this wide, and narrows with the margin down to the least its
// comment still reads in; with less room than that beside the page, the cards leave the margin and
// open from their passages instead, at the full width. The stylesheet takes the widths from here.
export const CARD_WIDTH = 280;
export const CARD_MIN = 168;
// With room, cards sit --space-8 clear of the page and --space-6 clear of the pane's edge; short of
// room the gaps close first, to --space-4 each, before the card narrows.
export const MARGIN_INSET = 32 + 24;
export const MARGIN_INSET_TIGHT = 16 + 16;
// The underline sits below the line's box, so a press just under the words still reaches it.
export const UNDERLINE_REACH = 8;
// Each state is its own highlight, named as the stylesheet paints it.
export const HIGHLIGHTS: Readonly<
  Record<PassageState | "commented" | "pointed", string>
> = {
  commented: "document-passage",
  selected: "document-passage-selected",
  pointed: "document-passage-pointed",
};

/** The text position under a point, by whichever of the two ways the browser offers. */
export function caretAt(
  x: number,
  y: number,
): { node: Node; offset: number } | null {
  if (typeof document.caretPositionFromPoint === "function") {
    const caret = document.caretPositionFromPoint(x, y);
    return caret === null
      ? null
      : { node: caret.offsetNode, offset: caret.offset };
  }
  const range = document.caretRangeFromPoint(x, y);
  return range === null
    ? null
    : { node: range.startContainer, offset: range.startOffset };
}

// Every page on screen shares one highlight registry, so each keeps its own ranges here.
const painted = new Map<object, readonly Painted[]>();

export function paint(owner: object, marks: readonly Painted[]) {
  if (typeof CSS === "undefined" || !("highlights" in CSS)) return;
  if (marks.length === 0) painted.delete(owner);
  else painted.set(owner, marks);
  const all = [...painted.values()].flat();
  for (const highlight of Object.values(HIGHLIGHTS)) {
    const ranges = all
      .filter((mark) => mark.highlight === highlight)
      .map((mark) => mark.range);
    if (ranges.length === 0) CSS.highlights.delete(highlight);
    else CSS.highlights.set(highlight, new Highlight(...ranges));
  }
}

/** Where each run of a quote starts in a text, in order. */
function quoteRuns(text: string, quote: string): number[] {
  const runs: number[] = [];
  if (quote.length === 0) return runs;
  for (
    let at = text.indexOf(quote);
    at !== -1;
    at = text.indexOf(quote, at + 1)
  )
    runs.push(at);
  return runs;
}

/** Which run of a quote starts at a place in a text: a passage names its run by this. */
export const occurrenceAt = (text: string, quote: string, start: number) =>
  quoteRuns(text, quote).indexOf(start);

/** Where a passage starts in a text, or -1 when its run of the quote is not there. */
export const passageStart = (
  text: string,
  passage: Pick<MarginPassage, "quote" | "occurrence">,
) => quoteRuns(text, passage.quote)[passage.occurrence] ?? -1;

/**
 * Finds passages in the document's text, across inline elements. The text is read once, so every
 * passage on the page is found from one pass over it.
 */
export function passageFinder(
  root: HTMLElement,
): (passage: MarginPassage) => Range | null {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const nodes: { node: Text; start: number }[] = [];
  let text = "";
  for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
    const run = node as Text;
    nodes.push({ node: run, start: text.length });
    text += run.data;
  }
  return (passage) => {
    const at = passageStart(text, passage);
    if (at === -1) return null;
    const end = at + passage.quote.length;
    const from = nodes.findLast((entry) => entry.start <= at);
    const to = nodes.findLast((entry) => entry.start < end);
    if (from === undefined || to === undefined) return null;
    const range = document.createRange();
    range.setStart(from.node, at - from.start);
    range.setEnd(to.node, end - to.start);
    return range;
  };
}

export function same<T>(
  was: readonly T[],
  now: readonly T[],
  equal: (a: T, b: T) => boolean,
): boolean {
  return (
    was.length === now.length &&
    was.every((item, index) => {
      const other = now[index];
      return other !== undefined && equal(item, other);
    })
  );
}

/**
 * The section being read: the last whose heading has reached the top of the view, where a jump to
 * it lands. A section whose heading never can, near the end of a document, is reached at the end:
 * scrolled to the foot, the last heading in view is the one being read. Null above the first.
 */
export function sectionRead(
  headings: readonly { id: string; top: number }[],
  line: number,
  end: number | null,
): string | null {
  const reached = (top: number) => top <= (end ?? line);
  return headings.findLast((heading) => reached(heading.top))?.id ?? null;
}

/** The document's sections: its headings at the top level it uses, with their anchors. */
export function readSections(body: HTMLElement): HTMLElement[] {
  const headings = [
    ...body.querySelectorAll<HTMLElement>(
      '[data-slot="prose"] > :is(h2, h3, h4)[id]',
    ),
  ];
  const top = Math.min(
    ...headings.map((heading) => Number(heading.tagName[1])),
  );
  return headings.filter((heading) => Number(heading.tagName[1]) === top);
}

/** Computes start and end handle coordinates for the passage currently being written. */
export function computePassageEnds(
  writing: { range: Range; place: PassagePlace } | undefined,
  frame: DOMRect | undefined,
): PassageEnds | null {
  if (writing === undefined || frame === undefined) return null;
  const lines = [...writing.range.getClientRects()].filter(
    (line) => line.width > 0,
  );
  const first = lines[0];
  const last = lines.at(-1);
  if (first === undefined || last === undefined) return null;
  return {
    id: writing.place.id,
    start: {
      x: first.left - frame.left,
      y: first.top - frame.top,
      height: first.height,
    },
    end: {
      x: last.right - frame.left,
      y: last.top - frame.top,
      height: last.height,
    },
  };
}

export function sameEnds(
  was: PassageEnds | null,
  next: PassageEnds | null,
): boolean {
  if (was === null || next === null || was.id !== next.id) return false;
  return (["start", "end"] as const).every(
    (side) =>
      was[side].x === next[side].x &&
      was[side].y === next[side].y &&
      was[side].height === next[side].height,
  );
}

export const samePlace = (a: PassagePlace, b: PassagePlace) =>
  a.id === b.id &&
  a.state === b.state &&
  a.top === b.top &&
  a.section === b.section &&
  a.found === b.found;

/** The passage under a point on the page, by the line of it that was pressed. */
export function findPassageAt(
  places: readonly PassagePlace[],
  ranges: ReadonlyMap<string, Range>,
  x: number,
  y: number,
): { place: PassagePlace; line: DOMRect } | null {
  for (const place of places) {
    const lines = ranges.get(place.id)?.getClientRects() ?? [];
    const line = [...lines].find(
      (rect) =>
        x >= rect.left &&
        x <= rect.right &&
        y >= rect.top &&
        y <= rect.bottom + UNDERLINE_REACH,
    );
    if (line !== undefined) return { place, line };
  }
  return null;
}

/** Reads headings, passage ranges, handle ends, and margin places in one DOM pass. */
export function measureSheetLayout(
  paper: HTMLElement,
  column: HTMLElement | null,
  pageColumn: HTMLElement | null,
  activePassages: readonly MarginPassage[],
) {
  const headingNodes = readSections(paper);
  const headings = headingNodes.flatMap((heading) =>
    heading.textContent === null
      ? []
      : [
          {
            id: heading.id,
            title: heading.textContent,
            top: heading.getBoundingClientRect().top,
          },
        ],
  );
  const origin = column?.getBoundingClientRect().top ?? 0;
  // A passage's run is counted in the document's text alone, as it was selected, not the title.
  const text = paper.querySelector<HTMLElement>('[data-slot="prose"]');
  const find = text === null ? () => null : passageFinder(text);
  const found = activePassages
    .flatMap((passage) => {
      const range = find(passage);
      if (range === null) return [];
      const top = range.getBoundingClientRect().top;
      const section =
        headings.findLast((heading) => heading.top <= top)?.id ?? null;
      return [
        {
          range,
          place: { ...passage, top: top - origin, section, found: true },
        },
      ];
    })
    .sort((a, b) => a.place.top - b.place.top);
  const missing = activePassages
    .filter((passage) => !found.some((hit) => hit.place.id === passage.id))
    .map((passage) => ({ ...passage, top: 0, section: null, found: false }));
  const writing = found.find((hit) => hit.place.state === "selected");
  const ends = computePassageEnds(writing, pageColumn?.getBoundingClientRect());
  return {
    headingNodes,
    headings,
    found,
    ends,
    places: [...missing, ...found.map((hit) => hit.place)],
    roomy:
      column === null || column.clientWidth - MARGIN_INSET_TIGHT >= CARD_MIN,
  };
}
