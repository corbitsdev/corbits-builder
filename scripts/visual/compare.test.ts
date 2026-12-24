import { test, expect } from "bun:test";
import { PNG } from "pngjs";
import { compare, isSingleColour } from "./compare.ts";

export function png(red: number, width = 20, height = 20) {
  const image = new PNG({ width, height });
  for (let i = 0; i < image.data.length; i += 4) {
    image.data[i] = red;
    image.data[i + 1] = 0;
    image.data[i + 2] = 0;
    image.data[i + 3] = 255;
  }
  return PNG.sync.write(image);
}

test("identical screenshots have no differing pixels and no image", () => {
  const shot = png(0);
  expect(compare(shot, Buffer.from(shot))).toEqual({
    pixels: 0,
    anyPixels: 0,
    total: 0,
  });
  // The same picture encoded twice still matches without the byte shortcut.
  expect(compare(png(0), PNG.sync.write(PNG.sync.read(png(0)))).pixels).toBe(0);
});

test("a changed screenshot counts its pixels and draws them", () => {
  const result = compare(png(0), png(255));
  expect(result.pixels).toBe(400);
  expect(PNG.sync.read(result.image as Buffer).width).toBe(20);
});

test("a size difference counts as change, drawn at the larger size", () => {
  const result = compare(png(0, 20, 20), png(0, 20, 30));
  expect(result.pixels).toBeGreaterThan(0);
  expect(PNG.sync.read(result.image as Buffer).height).toBe(30);
});

function block(background: number, left: number, ink: number) {
  const image = new PNG({ width: 40, height: 10 });
  for (let i = 0; i < image.data.length; i += 4)
    image.data.set([background, background, background, 255], i);
  for (let x = left; x < left + 5; x++)
    image.data.set([ink, ink, ink, 255], (5 * 40 + x) * 4);
  return PNG.sync.write(image);
}
const colourAt = (image: Buffer | undefined, x: number) => [
  ...PNG.sync
    .read(image as Buffer)
    .data.subarray((5 * 40 + x) * 4, (5 * 40 + x) * 4 + 3),
];

test("a moved block is red where it was and green where it is now", () => {
  const result = compare(block(255, 2, 0), block(255, 30, 0));
  const [was, now] = [colourAt(result.image, 3), colourAt(result.image, 31)];
  expect(was[0]).toBeGreaterThan(was[1]);
  expect(now[1]).toBeGreaterThan(now[0]);
});

test("a change under the threshold is still counted and drawn, in yellow", () => {
  const result = compare(block(255, 2, 255), block(255, 2, 245));
  expect(result.pixels).toBe(0);
  expect(result.anyPixels).toBe(5);
  const [red, green, blue] = colourAt(result.image, 3);
  expect(red).toBeGreaterThan(blue);
  expect(green).toBeGreaterThan(blue);
});

test("a blank render is a single colour", () => {
  expect(isSingleColour(png(10))).toBe(true);
  const image = PNG.sync.read(png(10));
  image.data[0] = 99;
  expect(isSingleColour(PNG.sync.write(image))).toBe(false);
});
