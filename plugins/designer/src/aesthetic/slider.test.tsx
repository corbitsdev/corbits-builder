import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { STOPS } from "./schema.ts";
import { AestheticSlider, grip, stopAt, weights } from "./slider.tsx";

test("a pointer picks the stop whose segment it is over", () => {
  expect(
    [10, 90, 110, 190, 210, 290, 310, 390].map((x) => stopAt(x, 400)),
  ).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
});

test("a pointer past either end of the track picks that end's stop", () => {
  expect([stopAt(-30, 400), stopAt(430, 400)]).toEqual([1, 4]);
});

test("a track laid out with no width has no stop under the pointer", () => {
  expect([stopAt(0, 0), stopAt(10, 0), stopAt(-5, -1)]).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
});

type Kind = "press" | "move" | "up" | "cancel";

const mouse = (kind: Kind, pointer: number, x = 0) => ({
  kind,
  pointer,
  touch: false,
  x,
  y: 0,
});

const touch = (kind: Kind, x: number, y: number) => ({
  kind,
  pointer: 1,
  touch: true,
  x,
  y,
});

test("a pointer holding the slider picks no stop once the slider is disabled mid-drag", () => {
  const { hold } = grip(null, mouse("press", 1), false);
  expect(grip(hold, mouse("move", 1), true)).toEqual({ hold, picks: false });
});

test("a disabled slider still lets go of the pointer that held it", () => {
  const { hold } = grip(null, mouse("press", 1), false);
  expect(grip(hold, mouse("up", 1), true).hold).toBeNull();
});

test("a second pointer takes the slider only after the first lets go", () => {
  const first = grip(null, mouse("press", 1), false);
  expect(grip(first.hold, mouse("press", 2), false)).toEqual({
    hold: first.hold,
    picks: false,
  });
  expect(grip(first.hold, mouse("move", 2), false).picks).toBe(false);
  const released = grip(first.hold, mouse("up", 1), false);
  expect(grip(released.hold, mouse("press", 2), false).picks).toBe(true);
});

test("a mouse picks a stop as it presses", () => {
  expect(grip(null, mouse("press", 1), false).picks).toBe(true);
});

test("a touch the browser takes as a scroll picks no stop", () => {
  const pressed = grip(null, touch("press", 100, 100), false);
  const moved = grip(pressed.hold, touch("move", 102, 110), false);
  const cancelled = grip(moved.hold, touch("cancel", 102, 110), false);
  expect([pressed.picks, moved.picks, cancelled]).toEqual([
    false,
    false,
    { hold: null, picks: false },
  ]);
});

test("a tap picks a stop as it lifts", () => {
  const { hold } = grip(null, touch("press", 100, 100), false);
  expect(grip(hold, touch("up", 100, 100), false)).toEqual({
    hold: null,
    picks: true,
  });
});

test("a touch drags the slider once it has moved far enough sideways", () => {
  const { hold } = grip(null, touch("press", 100, 100), false);
  const nudged = grip(hold, touch("move", 108, 100), false);
  const dragged = grip(nudged.hold, touch("move", 130, 104), false);
  const followed = grip(dragged.hold, touch("move", 135, 140), false);
  expect([nudged.picks, dragged.picks, followed.picks]).toEqual([
    false,
    true,
    true,
  ]);
});

test("a dragged touch picks no stop again as it lifts", () => {
  const { hold } = grip(null, touch("press", 100, 100), false);
  const dragged = grip(hold, touch("move", 130, 100), false);
  expect(grip(dragged.hold, touch("up", 130, 100), false).picks).toBe(false);
});

test("each side label is bolder the nearer the slider is to it", () => {
  expect(STOPS.map(weights)).toEqual([
    { left: "bold", right: "regular" },
    { left: "semibold", right: "medium" },
    { left: "medium", right: "semibold" },
    { left: "regular", right: "bold" },
  ]);
});

test("a screen reader hears the chosen stop's caption as the slider's value", () => {
  const captions = ["first", "second", "third", "fourth"] as const;
  const markup = renderToStaticMarkup(
    <AestheticSlider
      label="slider"
      left="left"
      right="right"
      captions={captions}
      position={3}
    />,
  );
  expect(markup).toContain(`aria-valuetext="${captions[2]!}"`);
});
