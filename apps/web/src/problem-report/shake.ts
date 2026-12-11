const COOLDOWN_MS = 4000;
const MIN_REVERSALS = 4;
const MIN_SWING_PX = 40;
const MIN_TOTAL_PX = 400;
const WINDOW_MS = 600;

export type ShakeDetector = {
  feed: (x: number, timestampMs: number) => boolean;
  reset: () => void;
};

export function createShakeDetector(onTrigger: () => void): ShakeDetector {
  let anchorTs: number | null = null;
  let anchorX: number | null = null;
  let cooldownUntil = -Infinity;
  let direction: -1 | 1 | null = null;
  let extremeTs: number | null = null;
  let extremeX: number | null = null;
  let lastTs: number | null = null;
  let swings: { distance: number; startedAt: number }[] = [];

  const clear = () => {
    anchorTs = null;
    anchorX = null;
    direction = null;
    extremeTs = null;
    extremeX = null;
    lastTs = null;
    swings = [];
  };

  const feed = (x: number, ts: number): boolean => {
    if (!Number.isFinite(x) || !Number.isFinite(ts)) return false;
    if (lastTs !== null && ts - lastTs > WINDOW_MS) clear();
    lastTs = ts;
    if (
      anchorX === null ||
      anchorTs === null ||
      extremeX === null ||
      extremeTs === null
    ) {
      anchorTs = ts;
      anchorX = x;
      extremeTs = ts;
      extremeX = x;
      return false;
    }

    swings = swings.filter((s) => s.startedAt >= ts - WINDOW_MS);
    if (direction === null) {
      if (Math.abs(x - anchorX) < MIN_SWING_PX) return false;
      if (x > anchorX) direction = 1;
      else direction = -1;
      extremeTs = ts;
      extremeX = x;
      return false;
    }
    if (
      (direction === 1 && x >= extremeX) ||
      (direction === -1 && x <= extremeX)
    ) {
      extremeTs = ts;
      extremeX = x;
      return false;
    }
    if (Math.abs(x - extremeX) < MIN_SWING_PX) return false;

    if (anchorTs >= ts - WINDOW_MS) {
      swings.push({
        distance: Math.abs(extremeX - anchorX),
        startedAt: anchorTs,
      });
    }
    anchorTs = extremeTs;
    anchorX = extremeX;
    extremeTs = ts;
    extremeX = x;
    if (direction === 1) direction = -1;
    else direction = 1;

    let travel = Math.abs(extremeX - anchorX);
    for (const s of swings) travel += s.distance;
    if (
      swings.length < MIN_REVERSALS ||
      travel < MIN_TOTAL_PX ||
      ts < cooldownUntil
    ) {
      return false;
    }

    cooldownUntil = ts + COOLDOWN_MS;
    clear();
    onTrigger();
    return true;
  };

  return {
    feed,
    reset: clear,
  };
}

export function startShakeTrigger(onTrigger: () => void): () => void {
  if (typeof window === "undefined") return () => {};
  const detector = createShakeDetector(onTrigger);
  let activePointerId: number | null = null;

  const onPointerMove = (event: PointerEvent) => {
    // Ignore drags and text selection while any mouse button is held.
    if (event.buttons !== 0) {
      activePointerId = null;
      detector.reset();
      return;
    }
    if (activePointerId !== null && event.pointerId !== activePointerId) {
      detector.reset();
    }
    activePointerId = event.pointerId;
    detector.feed(event.clientX, event.timeStamp);
  };

  window.addEventListener("pointermove", onPointerMove, { passive: true });
  return () => {
    window.removeEventListener("pointermove", onPointerMove);
    activePointerId = null;
    detector.reset();
  };
}
