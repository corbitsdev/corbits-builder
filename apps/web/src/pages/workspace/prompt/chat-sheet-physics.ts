import type { PointerEvent, RefObject } from "react";
import { flushSync } from "react-dom";

const PRESS_PX = 6;
const OPENS_AT_PX = 140;
const FLICK_PX_PER_MS = 0.55;
const FLICK_WINDOW_MS = 90;
const MAX_PX_PER_MS = 3;
const RUBBER_PX = 72;
const FADE_PX = 32;
const EDGE_PX = 32;
const SPRING = { stiffness: 260, damping: 32 };
const STEP_S = 1 / 120;

export type SheetRefs = {
  sheetRef: RefObject<HTMLDivElement | null>;
  edgeRef: RefObject<HTMLDivElement | null>;
  historyRef: RefObject<HTMLDivElement | null>;
  messagesRef: RefObject<HTMLDivElement | null>;
  gripRef: RefObject<HTMLDivElement | null>;
  handleRef: RefObject<HTMLDivElement | null>;
};

const reducedMotion = () =>
  typeof window !== "undefined" &&
  window.matchMedia("(prefers-reduced-motion: reduce)").matches;

export function resistHeight(raw: number, max: number): number {
  if (raw <= 0) return 0;
  if (raw <= max) return raw;
  const over = raw - max;
  return max + (RUBBER_PX * over) / (over + RUBBER_PX);
}

export function measureOpenHeight(history: HTMLDivElement | null): number {
  if (history === null) return 0;
  const wasHidden = history.hidden;
  const wasHeight = history.style.height;
  history.hidden = false;
  history.style.height = "";
  const measured = history.getBoundingClientRect().height;
  history.style.height = wasHeight;
  history.hidden = wasHidden;
  return measured;
}

const historyOverflow = (history: HTMLElement, messages: HTMLElement | null) =>
  history.getBoundingClientRect().top -
  (messages?.getBoundingClientRect().top ?? 0);

export function paintSheetFrame(refs: SheetRefs, next: number) {
  const history = refs.historyRef.current;
  if (history === null) return;
  const messages = refs.messagesRef.current;
  // The fade stops short of the newest line unless that line is only partly in. Measured before the
  // new height is set so no frame forces a layout.
  const newestTop =
    messages?.lastElementChild?.getBoundingClientRect().top ?? 0;
  const room = newestTop - history.getBoundingClientRect().top;
  const fade = Math.max(
    0,
    Math.min(
      FADE_PX,
      historyOverflow(history, messages),
      room > 0 ? room : FADE_PX,
    ),
  );
  history.style.height = `${String(next)}px`;
  history.style.setProperty("--fade", `${String(fade)}px`);
  const presence = Math.min(1, Math.max(0, next) / EDGE_PX) ** 2;
  refs.edgeRef.current?.style.setProperty("opacity", String(presence));
  if (refs.gripRef.current !== null) {
    refs.gripRef.current.style.opacity = String(1 - presence);
    refs.handleRef.current?.style.setProperty("opacity", String(presence));
  }
}

export function clearSheetFrame(refs: SheetRefs) {
  refs.historyRef.current?.style.removeProperty("height");
  refs.historyRef.current?.style.removeProperty("--fade");
  refs.edgeRef.current?.style.removeProperty("opacity");
  refs.gripRef.current?.style.removeProperty("opacity");
  refs.handleRef.current?.style.removeProperty("opacity");
}

export function runSpringGlide(params: {
  to: "open" | "closed";
  velocity: number;
  height: RefObject<number>;
  spring: RefObject<number | null>;
  openHeight: () => number;
  paint: (next: number) => void;
  settle: (next: "open" | "closed") => void;
  setMoving: (moving: boolean) => void;
  stopSpring: () => void;
}) {
  const {
    to,
    velocity,
    height,
    spring,
    openHeight,
    paint,
    settle,
    setMoving,
    stopSpring,
  } = params;
  stopSpring();
  if (reducedMotion()) return settle(to);
  setMoving(true);
  let v = velocity;
  let last = performance.now();
  const step = (now: number) => {
    const top = openHeight();
    const target = to === "open" ? top : 0;
    const dt = Math.min(64, now - last) / 1000;
    last = now;
    const steps = Math.ceil(dt / STEP_S);
    let next = height.current;
    for (let i = 0; i < steps; i += 1) {
      v +=
        (-SPRING.stiffness * (next - target) - SPRING.damping * v) *
        (dt / steps);
      next += v * (dt / steps);
    }
    if (Math.abs(next - target) < 0.5 && Math.abs(v) < 20) return settle(to);
    paint(resistHeight(next, top));
    spring.current = requestAnimationFrame(step);
  };
  spring.current = requestAnimationFrame(step);
}

export function attachPullGesture(params: {
  event: PointerEvent<HTMLButtonElement>;
  from: number;
  pullRef: RefObject<AbortController | null>;
  height: RefObject<number>;
  onRefocusTarget: (target: "grip" | "handle") => void;
  stopSpring: () => void;
  setHeld: (held: boolean) => void;
  setMoving: (moving: boolean) => void;
  paint: (next: number) => void;
  openHeight: () => number;
  glide: (to: "open" | "closed", velocity?: number) => void;
}) {
  if (params.event.button !== 0) return;
  const pointer = params.event.pointerId;
  const startY = params.event.clientY;
  params.stopSpring();
  let moved = false;
  const recent = [{ y: startY, t: params.event.timeStamp }];
  let velocity = 0;
  params.setHeld(true);
  const move = (next: globalThis.PointerEvent) => {
    if (next.pointerId !== pointer) return;
    const travel = startY - next.clientY;
    if (!moved && Math.abs(travel) < PRESS_PX) return;
    if (!moved) {
      moved = true;
      params.height.current = params.from;
      flushSync(() => params.setMoving(true));
    }
    recent.push({ y: next.clientY, t: next.timeStamp });
    while (
      recent.length > 2 &&
      next.timeStamp - (recent[0]?.t ?? 0) > FLICK_WINDOW_MS
    )
      recent.shift();
    const first = recent[0] ?? { y: startY, t: params.event.timeStamp };
    const dt = next.timeStamp - first.t;
    if (dt > 0)
      velocity = Math.max(
        -MAX_PX_PER_MS,
        Math.min(MAX_PX_PER_MS, (first.y - next.clientY) / dt),
      );
    params.paint(resistHeight(params.from + travel, params.openHeight()));
  };
  const end = (next: globalThis.PointerEvent) => {
    if (next.pointerId !== pointer) return;
    listening.abort();
    params.setHeld(false);
    if (!moved) return;
    const lastMove = recent.at(-1)?.t ?? next.timeStamp;
    if (next.timeStamp - lastMove > FLICK_WINDOW_MS) velocity = 0;
    const swallow = (click: Event) => click.preventDefault();
    window.addEventListener("click", swallow, { once: true, capture: true });
    setTimeout(() => window.removeEventListener("click", swallow, true));
    const opens =
      Math.abs(velocity) > FLICK_PX_PER_MS
        ? velocity > 0
        : params.height.current >= OPENS_AT_PX;
    params.onRefocusTarget(opens ? "handle" : "grip");
    params.glide(opens ? "open" : "closed", velocity * 1000);
  };
  params.pullRef.current?.abort();
  const listening = new AbortController();
  params.pullRef.current = listening;
  const { signal } = listening;
  window.addEventListener("pointermove", move, { signal });
  window.addEventListener("pointerup", end, { signal });
  window.addEventListener("pointercancel", end, { signal });
}
