import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type MouseEvent,
  type PointerEvent,
  type RefObject,
} from "react";
import {
  attachPullGesture,
  clearSheetFrame,
  measureOpenHeight,
  paintSheetFrame,
  runSpringGlide,
  type SheetRefs,
} from "./chat-sheet-physics.ts";

export type { SheetRefs } from "./chat-sheet-physics.ts";
export type ChatSheetState = "closed" | "open";

type SheetMotionState = {
  forKey: string | number | undefined;
  state: ChatSheetState;
  moving: boolean;
  held: boolean;
};

function useSheetFocus(params: {
  refs: SheetRefs;
  state: ChatSheetState;
  moving: boolean;
  putBackTo: RefObject<HTMLElement | null> | undefined;
  readRefocus: () => "grip" | "handle" | null;
  setRefocus: (target: "grip" | "handle" | null) => void;
}) {
  const { refs, state, moving, putBackTo } = params;
  const readTarget = useEffectEvent(params.readRefocus);
  const writeTarget = useEffectEvent(params.setRefocus);
  useLayoutEffect(() => {
    const target = readTarget();
    if (target === null) return;
    const active = document.activeElement;
    if (
      active !== null &&
      active !== document.body &&
      !(active instanceof HTMLElement && !active.checkVisibility())
    ) {
      if (!moving) writeTarget(null);
      return;
    }
    writeTarget(null);
    const field = target === "grip" ? (putBackTo?.current ?? null) : null;
    if (field !== null) return field.focus();
    const within = (target === "grip" ? refs.gripRef : refs.handleRef).current;
    (
      within?.querySelector<HTMLElement>('[data-slot="pull-handle"]') ??
      within?.querySelector<HTMLElement>("button")
    )?.focus();
  }, [state, moving, putBackTo, refs.gripRef, refs.handleRef]);
}

function useSheetDismiss(params: {
  refs: SheetRefs;
  state: ChatSheetState;
  moving: boolean;
  held: boolean;
  setRefocus: (target: "grip" | "handle" | null) => void;
  setHeight: (value: number) => void;
  glide: (to: "open" | "closed", velocity?: number) => void;
  settle: (next: "open" | "closed") => void;
}) {
  const { refs, state, moving, held } = params;
  const onDismissAway = useEffectEvent(() => {
    params.setHeight(measureOpenHeight(refs.historyRef.current));
    params.glide("closed");
  });
  const onEscapeClose = useEffectEvent((inside: boolean) => {
    params.setRefocus(inside ? "grip" : null);
    params.settle("closed");
  });

  useEffect(() => {
    if (state !== "open" || moving || held) return;
    const away = (event: globalThis.PointerEvent) => {
      const target = event.target;
      if (event.button !== 0 || !(target instanceof Element)) return;
      if (
        refs.sheetRef.current?.contains(target) ||
        target.closest(
          '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]',
        ) !== null
      )
        return;
      onDismissAway();
    };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [state, moving, held, refs.sheetRef]);

  useEffect(() => {
    if (state === "closed") return;
    const onKey = (event: globalThis.KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented) return;
      event.preventDefault();
      const active = document.activeElement;
      const inside = [refs.historyRef, refs.handleRef].some((ref) =>
        ref.current?.contains(active),
      );
      onEscapeClose(inside);
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [state, refs.historyRef, refs.handleRef]);
}

function useChatSheetState(args: {
  hasChat: boolean;
  sessionKey: string | number | undefined;
  defaultState: ChatSheetState;
  defaultPull: number | undefined;
  onUpChange: ((up: boolean) => void) | undefined;
}) {
  const { hasChat, sessionKey, defaultState, defaultPull, onUpChange } = args;
  const [raw, setRaw] = useState<SheetMotionState>(() => ({
    forKey: sessionKey,
    state: hasChat ? defaultState : "closed",
    moving: hasChat ? defaultPull !== undefined : false,
    held: hasChat ? defaultPull !== undefined : false,
  }));
  const matched = hasChat && raw.forKey === sessionKey;
  const state: ChatSheetState = matched ? raw.state : "closed";
  const moving = matched ? raw.moving : false;
  const held = matched ? raw.held : false;
  const shown = state !== "closed" || moving;

  const baseFor = (current: SheetMotionState): SheetMotionState =>
    current.forKey === sessionKey
      ? current
      : { forKey: sessionKey, state: "closed", moving: false, held: false };

  const setState = (next: ChatSheetState) =>
    setRaw((current) => ({ ...baseFor(current), state: next }));
  const setMoving = (next: boolean) =>
    setRaw((current) => ({ ...baseFor(current), moving: next }));
  const setHeld = (next: boolean) =>
    setRaw((current) => ({ ...baseFor(current), held: next }));

  useEffect(() => {
    onUpChange?.(shown);
  }, [onUpChange, shown]);
  return { state, setState, moving, setMoving, held, setHeld, shown };
}

function keyPullTarget(key: string): "open" | "closed" | null {
  if (key === "ArrowUp" || key === "End") return "open";
  if (key === "ArrowDown" || key === "Home") return "closed";
  return null;
}

function useSheetFrameEffects(args: {
  refs: SheetRefs;
  hasChat: boolean;
  moving: boolean;
  readHeight: () => number;
  stopAll: () => void;
}) {
  const { refs, hasChat, moving } = args;
  const onStopAll = useEffectEvent(args.stopAll);
  const onReadHeight = useEffectEvent(args.readHeight);
  useEffect(() => () => onStopAll(), []);
  useLayoutEffect(() => {
    if (!hasChat) onStopAll();
  }, [hasChat]);
  useLayoutEffect(() => {
    if (moving) paintSheetFrame(refs, onReadHeight());
    else clearSheetFrame(refs);
  }, [moving, refs]);
}

function useSheetHandlers(args: {
  state: ChatSheetState;
  moving: boolean;
  shown: boolean;
  height: RefObject<number>;
  pull: RefObject<AbortController | null>;
  openHeight: () => number;
  stopSpring: () => void;
  setHeld: (held: boolean) => void;
  setMoving: (moving: boolean) => void;
  paint: (next: number) => void;
  glide: (to: "open" | "closed", velocity?: number) => void;
  go: (to: "open" | "closed", animate: boolean) => void;
  setRefocus: (target: "grip" | "handle" | null) => void;
}) {
  return {
    putBack: (animate: boolean) => args.go("closed", animate),
    startPull: (event: PointerEvent<HTMLButtonElement>) =>
      attachPullGesture({
        event,
        from: args.moving
          ? args.height.current
          : args.state === "open"
            ? args.openHeight()
            : 0,
        pullRef: args.pull,
        height: args.height,
        onRefocusTarget: args.setRefocus,
        stopSpring: args.stopSpring,
        setHeld: args.setHeld,
        setMoving: args.setMoving,
        paint: args.paint,
        openHeight: args.openHeight,
        glide: args.glide,
      }),
    press: (event: MouseEvent<HTMLButtonElement>) => {
      if (!event.defaultPrevented)
        args.go(args.shown ? "closed" : "open", event.detail !== 0);
    },
    keyPull: (event: KeyboardEvent<HTMLButtonElement>) => {
      const to = keyPullTarget(event.key);
      if (to === null) return;
      event.preventDefault();
      if ((to === "open") !== args.shown) args.go(to, false);
    },
  };
}

export function useChatSheetMotion(args: {
  refs: SheetRefs;
  hasChat: boolean;
  sessionKey?: string | number | undefined;
  defaultState: ChatSheetState;
  defaultPull: number | undefined;
  putBackTo: RefObject<HTMLElement | null> | undefined;
  onUpChange: ((up: boolean) => void) | undefined;
}) {
  const {
    refs,
    hasChat,
    sessionKey,
    defaultState,
    defaultPull,
    putBackTo,
    onUpChange,
  } = args;
  const { state, setState, moving, setMoving, held, setHeld, shown } =
    useChatSheetState({
      hasChat,
      sessionKey,
      defaultState,
      defaultPull,
      onUpChange,
    });
  const height = useRef(defaultPull ?? 0);
  // Which way the sheet last set off, so what answers its opening can start with the motion.
  const [toward, setToward] = useState<"open" | "closed">(state);
  const spring = useRef<number | null>(null);
  const refocus = useRef<"grip" | "handle" | null>(null);
  const pull = useRef<AbortController | null>(null);
  const openHeight = () => measureOpenHeight(refs.historyRef.current);
  const paint = (next: number) => {
    height.current = next;
    paintSheetFrame(refs, next);
  };
  const stopSpring = () => {
    if (spring.current !== null) cancelAnimationFrame(spring.current);
    spring.current = null;
  };
  const settle = (next: "open" | "closed") => {
    stopSpring();
    setMoving(false);
    setState(next);
  };
  const glide = (to: "open" | "closed", velocity = 0) => {
    setToward(to);
    runSpringGlide({
      to,
      velocity,
      height,
      spring,
      openHeight,
      paint,
      settle,
      setMoving,
      stopSpring,
    });
  };
  const go = (to: "open" | "closed", animate: boolean) => {
    refocus.current = to === "open" ? "handle" : "grip";
    if (!animate) return settle(to);
    if (!moving) height.current = to === "open" ? 0 : openHeight();
    glide(to);
  };
  const setRefocus = (target: "grip" | "handle" | null) => {
    refocus.current = target;
  };
  useSheetFrameEffects({
    refs,
    hasChat,
    moving,
    readHeight: () => height.current,
    stopAll: () => {
      pull.current?.abort();
      stopSpring();
    },
  });
  useSheetFocus({
    refs,
    state,
    moving,
    putBackTo,
    readRefocus: () => refocus.current,
    setRefocus,
  });
  useSheetDismiss({
    refs,
    state,
    moving,
    held,
    setRefocus,
    setHeight: (value) => {
      height.current = value;
    },
    glide,
    settle,
  });
  const handlers = useSheetHandlers({
    state,
    moving,
    shown,
    height,
    pull,
    openHeight,
    stopSpring,
    setHeld,
    setMoving,
    paint,
    glide,
    go,
    setRefocus,
  });
  return {
    sheetState: moving ? "moving" : state,
    toward: moving ? toward : state,
    shown,
    moving,
    held,
    ...handlers,
  };
}
