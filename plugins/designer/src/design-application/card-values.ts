import type {
  Json,
  JsonObject,
} from "@corbits-builder/schemas/plugin-settings";
import { JsonObject as Tree } from "@corbits-builder/schemas/plugin-settings";
import type { CardOverrides } from "../aesthetic/schema.ts";
import { SLIDER_CARD_KEYS } from "../aesthetic/traits.ts";

const HEX = /^#[0-9a-f]{6}$/i;
const SIZE = /^(\d*\.?\d+)(px|rem|ms|s)$/;
const CURVE = /^cubic-bezier\((.+)\)$/;

/** The design values Builder set on cards, by name, such as "radius.control": "20px". */
export function valuesOn(cards: CardOverrides = {}): Record<string, string> {
  // In the cards' order, since a saved value may come back with its keys in another.
  return Object.assign(
    {},
    ...SLIDER_CARD_KEYS.map((key) => cards[key]?.values),
  );
}

// A value written as CSS, as a design token file holds one of its type.
function parsed($type: Json | undefined, css: string): Json | undefined {
  if ($type === "color" && HEX.test(css)) {
    const components = [1, 3, 5].map(
      (at) => Number.parseInt(css.slice(at, at + 2), 16) / 255,
    );
    return { colorSpace: "srgb", components, hex: css };
  }
  if ($type === "dimension" || $type === "duration") {
    const [, value, unit] = SIZE.exec(css) ?? [];
    return unit === undefined ? undefined : { value: Number(value), unit };
  }
  if ($type === "number" || $type === "fontWeight")
    return Number.isNaN(Number(css)) ? undefined : Number(css);
  if ($type === "fontFamily")
    return css.split(",").map((name) => name.trim().replaceAll(/["']/g, ""));
  if ($type === "cubicBezier")
    return CURVE.exec(css)?.[1]?.split(",").map(Number);
  return undefined;
}

export type Placed = { tree: JsonObject; missing: string[]; wrong: string[] };

function place(
  node: JsonObject,
  [name = "", ...rest]: readonly string[],
  css: string,
  inherited?: Json,
): JsonObject | "missing" | "wrong" {
  const child = node[name];
  if (!Tree.allows(child)) return "missing";
  const $type = child["$type"] ?? inherited;
  if (rest.length > 0) {
    const placed = place(child, rest, css, $type);
    return typeof placed === "string" ? placed : { ...node, [name]: placed };
  }
  if (child["$value"] === undefined) return "missing";
  const $value = parsed($type, css);
  return $value === undefined
    ? "wrong"
    : { ...node, [name]: { ...child, $value } };
}

/** The design with these values in place, and the names it does not have or cannot hold as written. */
export function withValues(
  base: JsonObject,
  values: Readonly<Record<string, string>>,
): Placed {
  const result: Placed = { tree: base, missing: [], wrong: [] };
  for (const [path, css] of Object.entries(values)) {
    const placed = place(result.tree, path.split("."), css.trim());
    if (typeof placed === "string") result[placed].push(path);
    else result.tree = placed;
  }
  return result;
}
