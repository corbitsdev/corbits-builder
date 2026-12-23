type Color = {
  readonly components: readonly number[];
  readonly alpha?: number | undefined;
};

// The least contrast WCAG allows between text of a normal size and what it stands on.
const READABLE = 4.5;

function luminance({ components }: Color): number {
  const [red = 0, green = 0, blue = 0] = components.map((part) =>
    part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4,
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(one: Color, other: Color): number {
  const [a, b] = [luminance(one), luminance(other)];
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

/** A see-through color as it looks on the surface behind it. */
function over({ components, alpha = 1 }: Color, surface: Color): Color {
  return {
    components: components.map(
      (part, at) => part * alpha + (surface.components[at] ?? 0) * (1 - alpha),
    ),
  };
}

/** The text color for a fill on a card: the usual one, or the other where that reads better. */
export function textOn<Ink extends Color>(
  fill: Color,
  { usual, other, card }: { usual: Ink; other: Ink; card: Color },
): Ink {
  const shown = over(fill, card);
  const reads = contrast(usual, shown);
  if (reads >= READABLE || reads >= contrast(other, shown)) return usual;
  return other;
}
