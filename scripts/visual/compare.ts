import { PNG } from "pngjs";
import pixelmatch from "pixelmatch";

// Counts the pixels that differ between two screenshots, twice: over pixelmatch's threshold, which
// is what "changed" means, and at all. Draws the difference whenever any pixel differs.
// Identical bytes cannot differ, so they skip the decode. A size difference counts as change.
export function compare(before: Buffer, after: Buffer) {
  if (before.equals(after)) return { pixels: 0, anyPixels: 0, total: 0 };
  const a = PNG.sync.read(before);
  const b = PNG.sync.read(after);
  const width = Math.max(a.width, b.width);
  const height = Math.max(a.height, b.height);
  const left = new PNG({ width, height, fill: true });
  const right = new PNG({ width, height, fill: true });
  PNG.bitblt(a, left, 0, 0, a.width, a.height, 0, 0);
  PNG.bitblt(b, right, 0, 0, b.width, b.height, 0, 0);
  const pixels = pixelmatch(left.data, right.data, undefined, width, height, {
    threshold: 0.1,
  });
  const diff = new PNG({ width, height });
  const anyPixels = shade(left.data, right.data, diff.data, width, height);
  return {
    pixels,
    anyPixels,
    total: width * height,
    ...(anyPixels ? { image: PNG.sync.write(diff) } : {}),
  };
}

// The "after" picture in faded grey, with each differing pixel coloured. The hue says what happened:
// red where content was and is gone, green where content appears, yellow for any other change.
// The strength says how large the colour difference is, and the weakest difference still shows.
export type Kind = "removed" | "added" | "changed";
export const HUES: Record<Kind, [number, number, number]> = {
  removed: [255, 0, 0],
  added: [0, 190, 0],
  changed: [255, 200, 0],
};
const FLOOR = 0.35;
const FULL = 128;
// Content is the distance from a picture's own background, its top-left pixel.
const CONTENT = 96;
// Below this colour difference a pixel is never called removed or added.
const FAINT = 48;

// `luma` is the brightness of the "after" pixel. A quarter of it shows through, so text stays
// legible inside a large changed area.
export function tint(
  kind: Kind,
  delta: number,
  luma = 255,
): [number, number, number] {
  const strength = FLOOR + (1 - FLOOR) * Math.min(1, Math.sqrt(delta / FULL));
  // A faint change keeps the pixel's own darkness, so letter edges on a new fill stay letters.
  const trace =
    kind === "changed" && delta < FAINT
      ? luma / 255
      : 0.75 + (0.25 * luma) / 255;
  const channel = (hue: number) => (255 + (hue - 255) * strength) * trace;
  const [r, g, b] = HUES[kind];
  return [channel(r), channel(g), channel(b)];
}

function ink(image: Buffer, i: number) {
  let total = 0;
  for (let channel = 0; channel < 3; channel++)
    total += Math.abs((image[i + channel] ?? 0) - (image[channel] ?? 0));
  return total;
}

// Marks the pixels whose neighbourhood is largely changed, such as text on a new fill.
function insideChange(
  left: Buffer,
  right: Buffer,
  width: number,
  height: number,
) {
  const sums = new Uint32Array((width + 1) * (height + 1));
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4;
      const differs = left.readUInt32BE(i) === right.readUInt32BE(i) ? 0 : 1;
      sums[(y + 1) * (width + 1) + x + 1] =
        differs +
        sums[y * (width + 1) + x + 1] +
        sums[(y + 1) * (width + 1) + x] -
        sums[y * (width + 1) + x];
    }
  const at = (x: number, y: number) => sums[y * (width + 1) + x];
  return (i: number) => {
    const x = (i / 4) % width;
    const y = Math.floor(i / 4 / width);
    const x0 = Math.max(0, x - RADIUS);
    const x1 = Math.min(width, x + RADIUS + 1);
    const y0 = Math.max(0, y - RADIUS);
    const y1 = Math.min(height, y + RADIUS + 1);
    const changed = at(x1, y1) - at(x0, y1) - at(x1, y0) + at(x0, y0);
    return changed > 0.3 * (x1 - x0) * (y1 - y0);
  };
}
const RADIUS = 8;

function shade(
  left: Buffer,
  right: Buffer,
  out: Buffer,
  width: number,
  height: number,
) {
  const inside = insideChange(left, right, width, height);
  let count = 0;
  for (let i = 0; i < out.length; i += 4) {
    let delta = 0;
    for (let channel = 0; channel < 4; channel++)
      delta = Math.max(
        delta,
        Math.abs((left[i + channel] ?? 0) - (right[i + channel] ?? 0)),
      );
    const luma =
      0.299 * (right[i] ?? 0) +
      0.587 * (right[i + 1] ?? 0) +
      0.114 * (right[i + 2] ?? 0);
    out[i + 3] = 255;
    if (!delta) {
      // Unchanged content is faded, except inside a changed area, where it must stay readable.
      const fade = inside(i) ? 1 : 0.35;
      out.fill(Math.round(255 - (255 - luma) * fade), i, i + 3);
      continue;
    }
    count++;
    const was = ink(left, i);
    const now = ink(right, i);
    // Red and green only when content clearly goes or appears. A faint fill moving either way has no
    // direction worth claiming, because "background" differs from panel to panel.
    const kind =
      delta < FAINT || was > CONTENT === now > CONTENT
        ? "changed"
        : was > CONTENT
          ? "removed"
          : "added";
    out.set(tint(kind, delta, luma).map(Math.round), i);
  }
  return count;
}

// A blank render usually means the story failed to show anything, so the report warns.
export function isSingleColour(image: Buffer) {
  const { data } = PNG.sync.read(image);
  for (let i = 4; i < data.length; i += 4)
    if (
      data[i] !== data[0] ||
      data[i + 1] !== data[1] ||
      data[i + 2] !== data[2] ||
      data[i + 3] !== data[3]
    )
      return false;
  return true;
}
