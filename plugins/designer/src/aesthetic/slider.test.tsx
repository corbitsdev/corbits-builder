import { expect, test } from "bun:test";
import { renderToStaticMarkup } from "react-dom/server";
import { STOPS } from "./schema.ts";
import { AestheticSlider, stopAt, weights } from "./slider.tsx";

test("a pointer picks the stop whose segment it is over", () => {
  expect(
    [10, 90, 110, 190, 210, 290, 310, 390].map((x) => stopAt(x, 400)),
  ).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
});

test("a pointer past either end of the track picks that end's stop", () => {
  expect([stopAt(-30, 400), stopAt(430, 400)]).toEqual([1, 4]);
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
  const captions = ["first", "second", "third", "fourth"];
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
