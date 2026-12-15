import { describe, expect, test } from "bun:test";
import {
  resolveStickyCache,
  resolveStickySide,
  type RoomSpaceDescriptor,
} from "./room-view-hooks.ts";

const stickyReview: RoomSpaceDescriptor = {
  key: "screen:sig-1",
  title: "Review your design",
  place: "page",
  persistence: "sticky",
  shows: "design",
  opensOverProject: true,
};

const stickyReviewNext: RoomSpaceDescriptor = {
  ...stickyReview,
  key: "screen:sig-2",
};

const modalConnect: RoomSpaceDescriptor = {
  key: "screen:sig-modal",
  title: "Connect your server",
  place: "modal",
  persistence: "turn",
  shows: null,
  opensOverProject: false,
};

describe("resolveStickySide", () => {
  test("keeps sticky surface open across the async feedback gap and while working, then clears when turn completes", () => {
    const active = resolveStickySide({
      current: null,
      space: stickyReview,
      working: false,
      stickyFeedbackKey: null,
    });
    expect(active).toEqual({ side: stickyReview, observedWorking: false });

    // Real async gap: space cleared and sending finished before reload sets thinking=true.
    const duringGap = resolveStickySide({
      current: active,
      space: null,
      working: false,
      stickyFeedbackKey: stickyReview.key,
    });
    expect(duringGap).toEqual({ side: stickyReview, observedWorking: false });

    // Server reload arrives: working flips to true.
    const duringWork = resolveStickySide({
      current: duringGap,
      space: null,
      working: true,
      stickyFeedbackKey: stickyReview.key,
    });
    expect(duringWork).toEqual({ side: stickyReview, observedWorking: true });

    // Turn finishes: working transitions true -> false.
    const afterComplete = resolveStickySide({
      current: duringWork,
      space: null,
      working: false,
      stickyFeedbackKey: stickyReview.key,
    });
    expect(afterComplete).toBeNull();
  });

  test("clears sticky surface immediately after approval", () => {
    const cleared = resolveStickySide({
      current: { side: stickyReview, observedWorking: false },
      space: null,
      working: true,
      stickyFeedbackKey: null,
    });
    expect(cleared).toBeNull();
  });

  test("clears sticky surface immediately after cancellation", () => {
    const cleared = resolveStickySide({
      current: { side: stickyReview, observedWorking: false },
      space: null,
      working: true,
      stickyFeedbackKey: null,
    });
    expect(cleared).toBeNull();
  });

  test("replaces sticky surface when a new sticky surface arrives and clears on non-sticky surface", () => {
    const replaced = resolveStickySide({
      current: { side: stickyReview, observedWorking: true },
      space: stickyReviewNext,
      working: false,
      stickyFeedbackKey: stickyReview.key,
    });
    expect(replaced).toEqual({
      side: stickyReviewNext,
      observedWorking: false,
    });

    const clearedByModal = resolveStickySide({
      current: replaced,
      space: modalConnect,
      working: false,
      stickyFeedbackKey: null,
    });
    expect(clearedByModal).toBeNull();
  });
});

describe("resolveStickyCache", () => {
  test("updates cached element when props resolve after initial render and preserves resolved node on feedback", () => {
    type TestNode = { state: string; design: { version: number } | null };
    const loadingNode: TestNode = { state: "loading", design: null };
    const resolvedNode: TestNode = { state: "ready", design: { version: 2 } };

    const initial = resolveStickyCache({
      current: null,
      space: stickyReview,
      node: loadingNode,
      stickyUpdating: false,
      stickyKey: stickyReview.key,
    });
    expect(initial).toEqual({ key: stickyReview.key, node: loadingNode });

    const refreshed = resolveStickyCache({
      current: initial,
      space: stickyReview,
      node: resolvedNode,
      stickyUpdating: false,
      stickyKey: stickyReview.key,
    });
    expect(refreshed).toEqual({ key: stickyReview.key, node: resolvedNode });

    const duringFeedback = resolveStickyCache({
      current: refreshed,
      space: null,
      node: null,
      stickyUpdating: true,
      stickyKey: stickyReview.key,
    });
    expect(duringFeedback).toEqual({
      key: stickyReview.key,
      node: resolvedNode,
    });

    const afterTurnDone = resolveStickyCache({
      current: duringFeedback,
      space: null,
      node: null,
      stickyUpdating: false,
      stickyKey: null,
    });
    expect(afterTurnDone).toBeNull();
  });
});
