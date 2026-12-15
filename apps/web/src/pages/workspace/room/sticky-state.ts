export type RoomSpaceDescriptor = {
  key: string;
  title: string;
  place: "page" | "box" | "modal";
  persistence?: "turn" | "sticky" | "pinned";
  shows: string | null;
  /** It opens by itself over the project view as it starts to wait. */
  opensOverProject: boolean;
};

export type StickySideState = {
  /** The retained sticky page surface descriptor. */
  side: RoomSpaceDescriptor;
  /** True once `working === true` has been observed while `space === null`. */
  observedWorking: boolean;
} | null;

export type StickyCache<T = unknown> = { key: string; node: T } | null;

/**
 * Retains a sticky page surface from feedback submission through the async gap before `working`
 * flips to `true`, and clears it when a new space arrives, the user approves/cancels/closes it,
 * or `working` transitions from `true` back to `false` (turn completed).
 */
export function resolveStickySide(args: {
  current: StickySideState;
  space: RoomSpaceDescriptor | null;
  working: boolean;
  stickyFeedbackKey: string | null;
}): StickySideState {
  const { current, space, working, stickyFeedbackKey } = args;
  if (space !== null) {
    if (space.place !== "page" || space.persistence !== "sticky") return null;
    if (
      current !== null &&
      current.side === space &&
      !current.observedWorking
    ) {
      return current;
    }
    return { side: space, observedWorking: false };
  }
  if (
    current === null ||
    stickyFeedbackKey === null ||
    stickyFeedbackKey !== current.side.key
  ) {
    return null;
  }
  if (working) {
    return current.observedWorking
      ? current
      : { side: current.side, observedWorking: true };
  }
  return current.observedWorking ? null : current;
}

/**
 * Keeps the cached element for a sticky page surface fresh on every render with resolved props,
 * holds it during an active sticky feedback update, and clears it once the sticky surface ends.
 */
export function resolveStickyCache<T>(args: {
  current: StickyCache<T>;
  space: RoomSpaceDescriptor | null;
  node: T | null;
  stickyUpdating: boolean;
  stickyKey: string | null;
}): StickyCache<T> {
  const { current, space, node, stickyUpdating, stickyKey } = args;
  if (
    space !== null &&
    space.place === "page" &&
    space.persistence === "sticky" &&
    node !== null
  ) {
    return current?.key === space.key && current.node === node
      ? current
      : { key: space.key, node };
  }
  if (stickyUpdating && current !== null && current.key === stickyKey) {
    return current;
  }
  return null;
}
