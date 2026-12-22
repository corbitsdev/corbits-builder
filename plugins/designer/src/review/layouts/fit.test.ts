import { describe, expect, test } from "bun:test";
import { fitInside, packEvenly, splitRows } from "./fit.ts";

const phone = { ratio: 390 / 844 };
const room = { width: 1134, height: 690 };
const spacing = {
  gap: 16,
  groupGap: 32,
  rowGap: 32,
  rowExtra: 60,
  most: 844,
  least: 200,
};

describe("fitting pictures to the room", () => {
  test("keeps a picture's shape inside the box", () => {
    const { width, height } = fitInside(
      { width: 1080, height: 1920 },
      { width: 500, height: 960 },
    );
    expect(width).toBe(500);
    expect(height).toBeCloseTo(500 * (1920 / 1080));
  });

  test("splits a list so no row is left far behind the others", () => {
    const worth = (row: readonly number[]) =>
      -row.reduce((total, value) => total + value, 0);
    expect(splitRows([5, 1, 1, 1, 5], 2, worth)).toEqual([
      [5, 1],
      [1, 1, 5],
    ]);
  });

  test("puts a one-picture screen beside a three-picture screen when one row holds both", () => {
    const { rows, height } = packEvenly({
      groups: [[phone], [phone, phone, phone]],
      room,
      ...spacing,
    });
    expect(rows).toEqual([[0, 1]]);
    expect(height).toBeGreaterThan(500);
  });

  test("never draws a row wider than the room", () => {
    const groups = [3, 1, 2, 4, 2].map((count) =>
      Array.from({ length: count }, () => ({ ratio: 16 / 9, extra: 16 })),
    );
    const { rows, height } = packEvenly({ groups, room, ...spacing });
    for (const row of rows) {
      const pictures = row.reduce(
        (total, index) => total + (groups[index]?.length ?? 0),
        0,
      );
      const width =
        pictures * (height * (16 / 9) + 16) +
        (pictures - row.length) * 16 +
        (row.length - 1) * 32;
      expect(width).toBeLessThanOrEqual(room.width + 0.01);
    }
  });

  test("starts another row when the names would not fit side by side", () => {
    const named = { ...phone, least: 64 };
    const { rows } = packEvenly({
      groups: [[named], [named], [named]],
      room: { width: 150, height: 260 },
      ...spacing,
      gap: 0,
      groupGap: 12,
      least: 0,
    });
    expect(rows).toEqual([[0], [1, 2]]);
  });
});
