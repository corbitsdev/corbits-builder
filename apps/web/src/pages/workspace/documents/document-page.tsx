import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from "react";
import { dockFade } from "@corbits-builder/plugin-ui/dock-fade";
import type { DocumentSection } from "./document-contents.tsx";
import type { PaneBarGroup } from "../pane-bar.tsx";
import {
  CARD_MIN,
  CARD_WIDTH,
  MARGIN_INSET,
  MARGIN_INSET_TIGHT,
  SCROLL_KEYS,
  type MarginPassage,
  type PageWriting,
  type PassagePlace,
} from "./document-passages.ts";
import {
  useDocumentMeasure,
  useDocumentScroll,
  useMarginStacking,
  usePassageResizeDrag,
  usePointedHighlight,
} from "./document-page-hooks.ts";
import { useNarrowCard } from "./document-narrow-card.ts";
import {
  NarrowPassageCard,
  PageMarginColumn,
  PageSheetColumn,
  PageSideColumn,
} from "./document-page-parts.tsx";
import styles from "./document-page.module.css";

export {
  occurrenceAt,
  passageStart,
  sectionRead,
  type MarginPassage,
  type PageWriting,
  type PassagePlace,
  type PassageState,
} from "./document-passages.ts";

const PAGE_STYLE = {
  "--card-width": `${String(CARD_WIDTH)}px`,
  "--card-min": `${String(CARD_MIN)}px`,
  "--margin-inset": `${String(MARGIN_INSET)}px`,
  "--margin-inset-tight": `${String(MARGIN_INSET_TIGHT)}px`,
} as CSSProperties;

export type DocumentPageProps = {
  title: string;
  writing?: PageWriting | undefined;
  onResume?: (() => void) | undefined;
  files: PaneBarGroup;
  notes?: ReactNode;
  passages?: readonly MarginPassage[] | undefined;
  margin?: ((passage: PassagePlace, pointed: boolean) => ReactNode) | undefined;
  onResize?: ((id: string, range: Range) => void) | undefined;
  onPassagePress?: ((id: string) => void) | undefined;
  children: ReactNode;
};

function useDocumentPageHooks(
  props: DocumentPageProps,
  refs: {
    scroller: React.RefObject<HTMLDivElement | null>;
    sheet: React.RefObject<HTMLElement | null>;
    marginColumn: React.RefObject<HTMLDivElement | null>;
    pageColumn: React.RefObject<HTMLDivElement | null>;
    marginItems: React.RefObject<(HTMLDivElement | null)[]>;
  },
) {
  const { passages = [], margin, onResize, onPassagePress } = props;
  const headingsRef = useRef<HTMLElement[]>([]);
  const [pointed, setPointed] = useState<string | null>(null);
  const scroll = useDocumentScroll(refs.scroller, headingsRef);
  const measured = useDocumentMeasure({
    passages,
    scroller: refs.scroller,
    sheet: refs.sheet,
    marginColumn: refs.marginColumn,
    pageColumn: refs.pageColumn,
    onMeasuredHeadings: (nodes) => {
      headingsRef.current = nodes;
      scroll.follow();
    },
  });
  const narrow = margin !== undefined && !measured.roomy;
  usePointedHighlight(pointed, measured.places, measured.ranges);
  useMarginStacking(
    measured.places,
    margin !== undefined && !narrow,
    refs.marginItems,
  );
  const resizeFrom = usePassageResizeDrag({
    pageColumn: refs.pageColumn,
    sheet: refs.sheet,
    ends: measured.ends,
    ranges: measured.ranges,
    onResize,
  });
  const narrowCard = useNarrowCard({
    narrow,
    scroller: refs.scroller,
    places: measured.places,
    ranges: measured.ranges,
    onPassagePress,
  });
  const commented = new Set(measured.places.map((place) => place.section));
  const contents: readonly DocumentSection[] = measured.sections.map(
    (section) => ({ ...section, commented: commented.has(section.id) }),
  );
  return {
    pointed,
    setPointed,
    scroll,
    measured,
    narrow,
    resizeFrom,
    narrowCard,
    contents,
  };
}

export function DocumentPage(props: DocumentPageProps) {
  const cardId = useId();
  const scroller = useRef<HTMLDivElement>(null);
  const sheet = useRef<HTMLElement>(null);
  const marginColumn = useRef<HTMLDivElement>(null);
  const pageColumn = useRef<HTMLDivElement>(null);
  const marginItems = useRef<(HTMLDivElement | null)[]>([]);
  const st = useDocumentPageHooks(props, {
    scroller,
    sheet,
    marginColumn,
    pageColumn,
    marginItems,
  });
  return (
    <div
      ref={scroller}
      className={`${styles.reader} ${dockFade.scroller}`}
      style={PAGE_STYLE}
      data-slot="document-page"
      onScroll={() => {
        st.scroll.onScrollAdvance();
        st.narrowCard.syncCardOnScroll();
      }}
      onWheel={st.scroll.scrollOn}
      onTouchMove={st.scroll.scrollOn}
      onKeyDown={(event) => {
        if (SCROLL_KEYS.has(event.key)) st.scroll.scrollOn();
      }}
    >
      <div className={styles.layout}>
        <PageSideColumn
          files={props.files}
          contents={st.contents}
          current={st.scroll.current}
          onOpen={st.scroll.openSection}
        />
        <PageSheetColumn
          pageColumn={pageColumn}
          sheet={sheet}
          title={props.title}
          writing={props.writing}
          onResume={props.onResume}
          notes={props.notes}
          ends={st.measured.ends}
          onResize={props.onResize}
          onResizeFrom={st.resizeFrom}
          narrow={st.narrow}
          places={st.measured.places}
          openCardId={st.narrowCard.card?.id}
          cardId={cardId}
          pressable={st.narrowCard.pressable}
          ranges={st.measured.ranges}
          onOpenFromMark={st.narrowCard.openFromMark}
          onOpenFromKeys={st.narrowCard.openFromKeys}
          onPoint={st.setPointed}
        >
          {props.children}
        </PageSheetColumn>
        <PageMarginColumn
          marginColumn={marginColumn}
          margin={props.margin}
          narrow={st.narrow}
          places={st.measured.places}
          marginItems={marginItems}
          pointed={st.pointed}
          onPoint={st.setPointed}
        />
      </div>
      {st.narrowCard.openCard === undefined ||
      props.margin === undefined ? null : (
        <NarrowPassageCard
          openCard={st.narrowCard.openCard}
          cardRef={st.narrowCard.cardRef}
          cardId={cardId}
          pointed={st.pointed === st.narrowCard.openCard.id}
          onPoint={st.setPointed}
          onBlurAway={() => st.narrowCard.setCard(st.narrowCard.putAway)}
          margin={props.margin}
        />
      )}
    </div>
  );
}
