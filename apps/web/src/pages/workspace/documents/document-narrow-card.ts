import { useDismissablePopover } from "@corbits/react-ui";
import {
  useLayoutEffect,
  useRef,
  useState,
  type MouseEvent,
  type RefObject,
} from "react";
import {
  findPassageAt,
  MARGIN_GAP,
  type PassagePlace,
} from "./document-passages.ts";

function positionCardBox(
  box: HTMLDivElement,
  container: HTMLDivElement,
  line: DOMRect,
  fromKeys: boolean,
) {
  const containerRect = container.getBoundingClientRect();
  const below =
    line.bottom - containerRect.top + container.scrollTop + MARGIN_GAP;
  const above =
    line.top -
    containerRect.top +
    container.scrollTop -
    MARGIN_GAP -
    box.offsetHeight;
  const fitsBelow =
    line.bottom + MARGIN_GAP + box.offsetHeight <=
    containerRect.bottom - MARGIN_GAP;
  const useBelow = fitsBelow || above < MARGIN_GAP;
  box.style.top = `${String(useBelow ? below : above)}px`;
  box.dataset.side = useBelow ? "below" : "above";
  const relLeft = line.left - containerRect.left + container.scrollLeft;
  const maxLeft = Math.max(
    MARGIN_GAP,
    container.clientWidth - box.offsetWidth - MARGIN_GAP,
  );
  box.style.left = `${String(Math.max(MARGIN_GAP, Math.min(relLeft, maxLeft)))}px`;
  if (!fromKeys) delete box.dataset.keys;
  else {
    box.dataset.keys = "";
    box.focus({ preventScroll: true });
  }
}

function useAutoOpenSelectedCard(args: {
  narrow: boolean;
  places: readonly PassagePlace[];
  ranges: RefObject<Map<string, Range>>;
  cardTriggerRef: RefObject<HTMLButtonElement | null>;
  onOpen: (card: { id: string; line: DOMRect }) => void;
}) {
  const { narrow, places, ranges, cardTriggerRef, onOpen } = args;
  const opened = useRef<string | null>(null);
  useLayoutEffect(() => {
    const writing = places.find((place) => place.state === "selected");
    if (!narrow || writing === undefined) {
      opened.current = writing?.id ?? null;
      return;
    }
    if (opened.current === writing.id) return;
    const frame = requestAnimationFrame(() => {
      const line = ranges.current.get(writing.id)?.getClientRects()[0];
      if (line === undefined) return;
      opened.current = writing.id;
      cardTriggerRef.current = null;
      onOpen({ id: writing.id, line });
    });
    return () => cancelAnimationFrame(frame);
  }, [places, narrow, cardTriggerRef, ranges, onOpen]);
}

/** Manages the floating passage card used when the margin is too narrow for inline cards. */
export function useNarrowCard(args: {
  narrow: boolean;
  scroller: RefObject<HTMLDivElement | null>;
  places: readonly PassagePlace[];
  ranges: RefObject<Map<string, Range>>;
  onPassagePress: ((id: string) => void) | undefined;
}) {
  const { narrow, scroller, places, ranges, onPassagePress } = args;
  const [card, setCard] = useState<{ id: string; line: DOMRect } | null>(null);
  const writtenId = places.find((place) => place.state === "selected")?.id;
  const cardPlace = places.find((place) => place.id === card?.id);
  const activeCard = narrow && cardPlace !== undefined ? card : null;
  const openCard = activeCard !== null ? cardPlace : undefined;
  const putAway = (was: typeof card) => (was?.id === writtenId ? was : null);
  const { rootRef: cardRef, triggerRef: cardTriggerRef } =
    useDismissablePopover<HTMLDivElement, HTMLButtonElement>({
      open: openCard !== undefined,
      onOpenChange: (open) => {
        if (!open) setCard(putAway);
      },
    });
  useLayoutEffect(() => {
    const box = cardRef.current;
    const container = scroller.current;
    if (!narrow || activeCard === null || box === null || container === null)
      return;
    const liveLine =
      ranges.current.get(activeCard.id)?.getClientRects()[0] ?? activeCard.line;
    positionCardBox(box, container, liveLine, cardTriggerRef.current !== null);
  }, [narrow, activeCard, places, scroller, ranges, cardRef, cardTriggerRef]);
  useAutoOpenSelectedCard({
    narrow,
    places,
    ranges,
    cardTriggerRef,
    onOpen: setCard,
  });

  const pressable = narrow || onPassagePress !== undefined;
  const openFromMark = (event: MouseEvent) => {
    if (!pressable || window.getSelection()?.isCollapsed === false) return;
    const hit = findPassageAt(
      places,
      ranges.current,
      event.clientX,
      event.clientY,
    );
    if (hit === null) return;
    event.stopPropagation();
    if (hit.place.state !== "selected") onPassagePress?.(hit.place.id);
    if (!narrow) return;
    cardTriggerRef.current = null;
    setCard({ id: hit.place.id, line: hit.line });
  };
  const openFromKeys = (place: PassagePlace, button: HTMLButtonElement) => {
    const line =
      ranges.current.get(place.id)?.getClientRects()[0] ??
      button.getBoundingClientRect();
    cardTriggerRef.current = button;
    setCard({ id: place.id, line });
  };
  const syncCardOnScroll = () => {
    setCard(putAway);
  };
  return {
    card: activeCard,
    openCard,
    cardRef,
    putAway,
    setCard,
    pressable,
    openFromMark,
    openFromKeys,
    syncCardOnScroll,
  };
}
