import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type RefObject,
} from "react";
import {
  choiceOnGone,
  choiceOnTab,
  choiceOnWait,
  coverOf,
  NO_CHOICE,
  type SpaceChoice,
} from "./overlay.ts";

import {
  resolveStickyCache,
  resolveStickySide,
  type RoomSpaceDescriptor,
  type StickyCache,
  type StickySideState,
} from "./sticky-state.ts";

export {
  resolveStickyCache,
  resolveStickySide,
  type RoomSpaceDescriptor,
  type StickyCache,
  type StickySideState,
};

const inHistory = (node: Node) =>
  node instanceof Element &&
  node.closest('[data-slot="chat-history"]') !== null;

/** Words being written in the project view, such as a comment, which a screen opening would cover. */
function writingInProject() {
  const active = document.activeElement;
  if (!(active instanceof HTMLElement)) return false;
  if (active.closest('[data-slot="room-project"]') === null) return false;
  return active.isContentEditable || active.matches("input, textarea");
}

/** Measures the floating dock and chat grip so views above keep clear of them. */
export function useDockMetrics(
  mainRef: RefObject<HTMLDivElement | null>,
  dockRef: RefObject<HTMLDivElement | null>,
) {
  useLayoutEffect(() => {
    const main = mainRef.current;
    const box = dockRef.current;
    if (main === null || box === null) return;
    let grip: HTMLElement | null = null;
    const measure = () => {
      if (
        box.querySelector('[data-slot="chat-sheet"]:not([data-state="closed"])')
      )
        return;
      const boxHeight = `${String(box.offsetHeight)}px`;
      main.style.setProperty("--box-height", boxHeight);
      const top = box.getBoundingClientRect().top;
      const reach =
        grip === null ? 0 : Math.max(0, top - grip.getBoundingClientRect().top);
      const dockHeight = `${String(Math.ceil(box.offsetHeight + reach))}px`;
      main.style.setProperty("--dock-height", dockHeight);
      const frame = main.closest<HTMLElement>('[data-slot="room-frame"]');
      if (frame !== null) {
        frame.style.setProperty("--box-height", boxHeight);
        frame.style.setProperty("--dock-height", dockHeight);
      }
    };
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    const follow = () => {
      const found = box.querySelector<HTMLElement>('[data-slot="chat-grip"]');
      if (found !== grip) {
        if (grip !== null) observer.unobserve(grip);
        if (found !== null) observer.observe(found);
        grip = found;
      }
      measure();
    };
    follow();
    const changes = new MutationObserver((records) => {
      if (records.every((record) => inHistory(record.target))) return;
      follow();
    });
    changes.observe(box, {
      childList: true,
      subtree: true,
      attributeFilter: ["data-state"],
    });
    return () => {
      observer.disconnect();
      changes.disconnect();
    };
  }, [mainRef, dockRef]);
}

/** Manages focus transitions and Escape dismissal for overlays covering the room conversation. */
function useRoomOverlayFocus(args: {
  spaceKey: string | null;
  focusHeadingSeq: number;
  refocusBoxSeq: number;
  headingRef: RefObject<HTMLHeadingElement | null>;
  inputRef: RefObject<HTMLTextAreaElement | null> | null;
  projectOpen: boolean;
  paneRef: RefObject<HTMLElement | null>;
  covered: boolean;
  hasModal: boolean;
  onEscape: () => void;
}) {
  const {
    spaceKey,
    focusHeadingSeq,
    refocusBoxSeq,
    headingRef,
    inputRef,
    projectOpen,
    paneRef,
    covered,
    hasModal,
    onEscape,
  } = args;

  useEffect(() => {
    if (focusHeadingSeq > 0) headingRef.current?.focus();
  }, [focusHeadingSeq, headingRef]);

  useEffect(() => {
    if (refocusBoxSeq > 0) inputRef?.current?.focus();
  }, [refocusBoxSeq, inputRef]);

  const shownKey = useRef(spaceKey);
  useEffect(() => {
    const before = shownKey.current;
    shownKey.current = spaceKey;
    if (before === null || before === spaceKey) return;
    const active = document.activeElement;
    const lost =
      active === null ||
      active === document.body ||
      (active instanceof HTMLElement &&
        (active.closest('[data-slot="plugin-space"]') !== null ||
          active.closest('[data-slot="room-modal"]') !== null));
    if (lost) inputRef?.current?.focus();
  }, [spaceKey, inputRef]);

  useEffect(() => {
    if (!projectOpen) return;
    const opener = document.activeElement;
    paneRef.current?.focus();
    return () => {
      if (opener instanceof HTMLElement) opener.focus();
    };
  }, [projectOpen, paneRef]);

  const putAway = useEffectEvent(onEscape);
  useEffect(() => {
    if (!covered || hasModal) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      putAway();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [covered, hasModal]);
}

/** Tracks whether the conversation, project pane, or plugin space currently covers the room. */
export function useRoomSpaceState(args: {
  space: RoomSpaceDescriptor | null;
  working: boolean;
  stickyFeedbackKey: string | null;
  onClearStickyFeedback?: (() => void) | undefined;
  modalDismissed?: boolean | undefined;
  hasModal?: boolean | undefined;
  projectOpen: boolean;
  paneShown: string | null;
  closeProject: () => void;
  inputRef: RefObject<HTMLTextAreaElement | null> | null;
  paneRef: RefObject<HTMLElement | null>;
  chatUp: boolean;
}) {
  const {
    space,
    working,
    stickyFeedbackKey,
    onClearStickyFeedback,
    modalDismissed = false,
    hasModal = false,
    projectOpen,
    paneShown,
    closeProject,
    inputRef,
    paneRef,
    chatUp,
  } = args;
  const liveSide = space?.place === "page" ? space : null;
  const [stickyState, setStickyState] = useState<StickySideState>(null);
  const nextSticky = resolveStickySide({
    current: stickyState,
    space,
    working,
    stickyFeedbackKey,
  });
  if (nextSticky !== stickyState) {
    setStickyState(nextSticky);
  }
  const stickySide = nextSticky?.side ?? null;
  const side = liveSide ?? stickySide;
  const stickyUpdating = liveSide === null && stickySide !== null;
  const clearStickyFeedback = useEffectEvent(() => {
    onClearStickyFeedback?.();
  });
  const stickyStillMatches =
    stickyFeedbackKey !== null && stickySide?.key === stickyFeedbackKey;
  useEffect(() => {
    if (stickyFeedbackKey !== null && !stickyStillMatches) {
      clearStickyFeedback();
    }
  }, [stickyFeedbackKey, stickyStillMatches]);
  const sideKey = side?.key ?? null;
  const activeSpaceKey =
    sideKey ??
    (space?.place === "modal"
      ? modalDismissed
        ? null
        : space.key
      : (space?.key ?? null));
  const [prevSideKey, setPrevSideKey] = useState(sideKey);
  const [choice, setChoice] = useState<SpaceChoice>(NO_CHOICE);
  if (prevSideKey !== sideKey) {
    setPrevSideKey(sideKey);
    if (side === null) {
      setChoice(choiceOnGone(choice));
    } else {
      setChoice(
        choiceOnWait(choice, side, {
          projectOpen,
          writing: writingInProject(),
        }),
      );
    }
  }
  const [focusHeadingSeq, setFocusHeadingSeq] = useState(0);
  const [refocusBoxSeq, setRefocusBoxSeq] = useState(0);
  const cover = coverOf({ projectOpen, space: side, choice, paneShown });
  const headingRef = useRef<HTMLHeadingElement>(null);

  const opening = (tab: string) => {
    if (side === null) return;
    setChoice((current) => choiceOnTab(current, side, tab));
  };
  const openSpace = () => {
    if (choice.kind !== "opened") setChoice({ kind: "opened" });
    setFocusHeadingSeq((count) => count + 1);
  };
  const closeSheet = () => {
    setStickyState(null);
    onClearStickyFeedback?.();
    if (side !== null) setChoice({ kind: "closed", key: side.key });
    if (cover.kind === "space" && cover.over === "tab") closeProject();
    setRefocusBoxSeq((count) => count + 1);
  };
  const fullScreen = () => {
    if (cover.kind === "space") closeSheet();
    closeProject();
  };

  useRoomOverlayFocus({
    spaceKey: activeSpaceKey,
    focusHeadingSeq,
    refocusBoxSeq,
    headingRef,
    inputRef,
    projectOpen,
    paneRef,
    covered: cover.kind !== "chat",
    hasModal,
    onEscape: () => {
      if (chatUp) return;
      if (cover.kind === "space") closeSheet();
      else closeProject();
    },
  });

  return {
    side,
    stickyUpdating,
    cover,
    opening,
    openSpace,
    closeSheet,
    headingRef,
    fullScreen,
  };
}
