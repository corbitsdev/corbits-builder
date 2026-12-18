import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type FocusEvent,
  type RefObject,
} from "react";
import {
  choiceOnStopWriting,
  choiceOnTab,
  choiceOnWait,
  coverOf,
  NO_CHOICE,
  type RoomSpaceDescriptor,
  type SpaceChoice,
} from "./overlay.ts";

export type { RoomSpaceDescriptor };

const inHistory = (node: Node) =>
  node instanceof Element &&
  node.closest('[data-slot="chat-history"]') !== null;

/** Whether an event target is an editable field where a person may be drafting comments. */
function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  return target.isContentEditable || target.matches("input, textarea");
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
    modalDismissed = false,
    hasModal = false,
    projectOpen,
    paneShown,
    closeProject,
    inputRef,
    paneRef,
    chatUp,
  } = args;
  const side = space?.place === "page" ? space : null;
  const sideKey = side?.key ?? null;
  const activeSpaceKey =
    sideKey ??
    (space?.place === "modal"
      ? modalDismissed
        ? null
        : space.key
      : (space?.key ?? null));
  const [writing, setWriting] = useState(false);
  const [userChoice, setUserChoice] = useState<{
    key: string | null;
    choice: SpaceChoice;
  }>({ key: null, choice: NO_CHOICE });
  const choice: SpaceChoice =
    side === null
      ? NO_CHOICE
      : userChoice.key === side.key
        ? userChoice.choice
        : choiceOnWait(NO_CHOICE, side, { projectOpen, writing });
  const [focusHeadingSeq, setFocusHeadingSeq] = useState(0);
  const [refocusBoxSeq, setRefocusBoxSeq] = useState(0);
  const cover = coverOf({ projectOpen, space: side, choice, paneShown });
  const headingRef = useRef<HTMLHeadingElement>(null);

  const stopWriting = () => {
    if (!writing) return;
    setUserChoice((prev) => choiceOnStopWriting(prev, side, writing));
    setWriting(false);
  };
  const onProjectFocusCapture = (event: FocusEvent<HTMLElement>) => {
    if (isEditableTarget(event.target)) setWriting(true);
  };
  const onProjectBlurCapture = (event: FocusEvent<HTMLElement>) => {
    if (
      event.relatedTarget instanceof Node &&
      event.currentTarget.contains(event.relatedTarget) &&
      isEditableTarget(event.relatedTarget)
    ) {
      return;
    }
    stopWriting();
  };
  const opening = (tab: string) => {
    if (side === null) return;
    setUserChoice((prev) => {
      const current =
        prev.key === side.key
          ? prev.choice
          : choiceOnWait(NO_CHOICE, side, { projectOpen, writing });
      return { key: side.key, choice: choiceOnTab(current, side, tab) };
    });
  };
  const openSpace = () => {
    if (side !== null && choice.kind !== "opened") {
      setUserChoice({ key: side.key, choice: { kind: "opened" } });
    }
    setFocusHeadingSeq((count) => count + 1);
  };
  const closeSheet = () => {
    if (side !== null) {
      setUserChoice({
        key: side.key,
        choice: { kind: "closed", key: side.key },
      });
    }
    if (cover.kind === "space" && cover.over === "tab") {
      stopWriting();
      closeProject();
    }
    setRefocusBoxSeq((count) => count + 1);
  };
  const fullScreen = () => {
    if (cover.kind === "space") closeSheet();
    stopWriting();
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
      else {
        stopWriting();
        closeProject();
      }
    },
  });

  return {
    side,
    cover,
    opening,
    openSpace,
    closeSheet,
    headingRef,
    fullScreen,
    stopWriting,
    onProjectFocusCapture,
    onProjectBlurCapture,
  };
}
