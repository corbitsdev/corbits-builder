/** The arithmetic behind every layout: how big pictures can be so that they fill the room given. */

export type Size = { readonly width: number; readonly height: number };

/** One picture on a page: its proportions, and any width it takes that does not grow with it. */
export type Item = {
  readonly ratio: number;
  readonly extra?: number;
  /** The narrowest it may stand, for the name under it. */
  readonly least?: number;
};

const sum = (values: readonly number[]) =>
  values.reduce((total, value) => total + value, 0);

/** The largest a thing of this shape gets inside a box. */
export function fitInside({ width, height }: Size, box: Size): Size {
  const scale = Math.max(0, Math.min(box.width / width, box.height / height));
  return { width: width * scale, height: height * scale };
}

/** Splits a list, in order, into this many rows so that the row worth least is worth the most. */
export function splitRows<T>(
  items: readonly T[],
  rows: number,
  worth: (row: readonly T[]) => number,
): readonly (readonly T[])[] {
  const best = new Map<
    string,
    { worth: number; rows: readonly (readonly T[])[] }
  >();
  const from = (
    start: number,
    left: number,
  ): { worth: number; rows: readonly (readonly T[])[] } => {
    const key = `${String(start)}:${String(left)}`;
    const known = best.get(key);
    if (known !== undefined) return known;
    let found = {
      worth: worth(items.slice(start)),
      rows: [items.slice(start)] as readonly (readonly T[])[],
    };
    if (left > 1) {
      found = { worth: -Infinity, rows: [items.slice(start)] };
      for (let end = start + 1; end <= items.length - left + 1; end += 1) {
        const row = items.slice(start, end);
        const rest = from(end, left - 1);
        const least = Math.min(worth(row), rest.worth);
        if (least > found.worth)
          found = { worth: least, rows: [row, ...rest.rows] };
      }
    }
    best.set(key, found);
    return found;
  };
  return from(0, Math.max(1, Math.min(rows, items.length))).rows;
}

export type Packed = {
  /** The groups of each row, by their place in the list given. */
  readonly rows: readonly (readonly number[])[];
  /** The height every picture gets. */
  readonly height: number;
};

/**
 * Lays groups of pictures out like words on a page, every picture the same height, and picks the
 * number of rows that makes them largest. When even the best is smaller than `least`, the page is
 * let run longer than the room, and scrolls.
 */
export function packEvenly({
  groups,
  room,
  gap,
  groupGap,
  rowGap,
  rowExtra,
  most,
  least,
}: {
  groups: readonly (readonly Item[])[];
  room: Size;
  gap: number;
  groupGap: number;
  rowGap: number;
  /** What each row needs besides its pictures: names above, captions below. */
  rowExtra: number;
  most: number;
  least: number;
}): Packed {
  const filling = (row: readonly number[]) => {
    const own = row.map((index) => groups[index] ?? []);
    const fixed =
      groupGap * (row.length - 1) +
      sum(own.map((group) => gap * (group.length - 1))) +
      sum(own.flat().map(({ extra = 0 }) => extra));
    const named = sum(
      own
        .flat()
        .map(({ least: narrowest = 0, extra = 0 }) =>
          Math.max(0, narrowest - extra),
        ),
    );
    // A row whose names alone are too wide for the room is no way to lay it out.
    if (fixed + named > room.width) return 1;
    return (room.width - fixed) / sum(own.flat().map(({ ratio }) => ratio));
  };
  const all = groups.map((_, index) => index);
  let inRoom: Packed | undefined;
  let running: Packed | undefined;
  for (let count = 1; count <= Math.max(1, groups.length); count += 1) {
    const rows = splitRows(all, count, filling);
    const wide = Math.min(most, ...rows.map(filling));
    const tall = (room.height - rowGap * (count - 1)) / count - rowExtra;
    const height = Math.min(wide, tall);
    if (inRoom === undefined || height > inRoom.height)
      inRoom = { rows, height };
    if (
      running === undefined ||
      (running.height < least && wide > running.height)
    )
      running = { rows, height: wide };
  }
  if (inRoom === undefined || running === undefined)
    return { rows: [], height: 0 };
  if (inRoom.height >= least) return inRoom;
  // Once it scrolls anyway, a little larger than the least fills the rows better.
  return {
    rows: running.rows,
    height: Math.min(running.height, Math.max(least * 1.25, inRoom.height)),
  };
}

/** Each way to cut a list into rows, in order. */
export function cuts<T>(
  items: readonly T[],
): readonly (readonly (readonly T[])[])[] {
  if (items.length === 0) return [[]];
  return items.flatMap((_, index) =>
    cuts(items.slice(index + 1)).map((rest) => [
      items.slice(0, index + 1),
      ...rest,
    ]),
  );
}
