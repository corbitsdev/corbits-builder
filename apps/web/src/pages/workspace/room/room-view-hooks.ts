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

export type RoomSpaceDescriptor = {
  key: string;
  title: string;
  place: "page" | "box" | "modal";
  persistence?: "turn" | "sticky" | "pinned";
  shows: string | null;
  /** It opens by itself over the project view as it starts to wait. */
  opensOverProject: boolean;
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
        active.closest('[data-slot="plugin-space"]') !== null);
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
    if (!covered) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      putAway();
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [covered]);
}

/** Tracks whether the conversation, project pane, or plugin space currently covers the room. */
export function useRoomSpaceState(args: {
  space: RoomSpaceDescriptor | null;
  projectOpen: boolean;
  paneShown: string | null;
  closeProject: () => void;
  inputRef: RefObject<HTMLTextAreaElement | null> | null;
  paneRef: RefObject<HTMLElement | null>;
  chatUp: boolean;
}) {
  const {
    space,
    projectOpen,
    paneShown,
    closeProject,
    inputRef,
    paneRef,
    chatUp,
  } = args;
  const liveSide = space?.place === "page" ? space : null;
  const [stickySide, setStickySide] = useState<RoomSpaceDescriptor | null>(
    null,
  );
  const side = liveSide ?? stickySide;
  const stickyUpdating = liveSide === null && stickySide !== null;
  const spaceKey = space?.key ?? null;
  const [prevSpaceKey, setPrevSpaceKey] = useState(spaceKey);
  const [choice, setChoice] = useState<SpaceChoice>(NO_CHOICE);
  if (prevSpaceKey !== spaceKey) {
    setPrevSpaceKey(spaceKey);
    if (space === null) {
      if (stickySide === null) setChoice(choiceOnGone(choice));
    } else {
      if (space.place === "page" && space.persistence === "sticky") {
        setStickySide(space);
      } else if (stickySide !== null) {
        setStickySide(null);
      }
      setChoice(
        choiceOnWait(choice, space, {
          projectOpen,
          writing: writingInProject(),
        }),
      );
    }
  } else if (
    liveSide !== null &&
    liveSide.persistence === "sticky" &&
    stickySide?.key !== liveSide.key
  ) {
    setStickySide(liveSide);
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
    setStickySide(null);
    if (side !== null) setChoice({ kind: "closed", key: side.key });
    if (cover.kind === "space" && cover.over === "tab") closeProject();
    setRefocusBoxSeq((count) => count + 1);
  };
  const fullScreen = () => {
    if (cover.kind === "space") closeSheet();
    closeProject();
  };

  useRoomOverlayFocus({
    spaceKey,
    focusHeadingSeq,
    refocusBoxSeq,
    headingRef,
    inputRef,
    projectOpen,
    paneRef,
    covered: cover.kind !== "chat",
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
