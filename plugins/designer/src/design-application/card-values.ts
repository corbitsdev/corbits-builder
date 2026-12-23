import type {
  Json,
  JsonObject,
} from "@corbits-builder/schemas/plugin-settings";
import { JsonObject as Tree } from "@corbits-builder/schemas/plugin-settings";
import type { CardOverrides } from "../aesthetic/schema.ts";
import { SLIDER_CARD_KEYS } from "../aesthetic/traits.ts";

const HEX = /^#[0-9a-f]{6}([0-9a-f]{2})?$/i;
const SIZE = /^(\d*\.?\d+)(px|rem|ms|s)$/;
const LENGTH = /^(0|-?\d{1,3}(?:\.\d{1,4})?(?:px|rem))$/;
// Four layers is the most a stylesheet's shadow takes.
const MOST_LAYERS = 4;
const BORDER = /^(\S+) (solid|dashed|dotted) (\S+)$/;
const CLEAR = "#00000000";
const CURVE = /^cubic-bezier\((.+)\)$/;

/** The design values Builder set on cards, by name, such as "radius.control": "20px". */
export function valuesOn(cards: CardOverrides = {}): Record<string, string> {
  // In the cards' order, since a saved value may come back with its keys in another.
  return Object.assign(
    {},
    ...SLIDER_CARD_KEYS.map((key) => cards[key]?.values),
  );
}

const familyOf = (css?: string) =>
  css?.split(",")[0]?.trim().replaceAll(/["']/g, "");

/** The fonts Builder set on cards, by the name a person knows them by. */
export function fontsOn(cards?: CardOverrides) {
  const own = valuesOn(cards);
  return {
    title: familyOf(own["font.family.heading"]),
    body: familyOf(own["font.family.body"]),
  };
}

/** What the fonts are called: the pairing's name, or the fonts cards set in its place. */
export function fontNames(pairing: string, cards?: CardOverrides): string {
  const { title = pairing, body = pairing } = fontsOn(cards);
  return [...new Set([title, body])].join(" and ");
}

function colorOf(css: string) {
  if (css === "transparent") return colorOf(CLEAR);
  if (!HEX.test(css)) return undefined;
  const [red = 0, green = 0, blue = 0, alpha = 1] = [1, 3, 5, 7]
    .slice(0, (css.length - 1) / 2)
    .map((at) => Number.parseInt(css.slice(at, at + 2), 16) / 255);
  const components = [red, green, blue];
  return { colorSpace: "srgb", components, alpha, hex: css.slice(0, 7) };
}

function lengthOf(css = "") {
  if (!LENGTH.test(css)) return undefined;
  const unit = css.endsWith("rem") ? "rem" : "px";
  return { value: Number.parseFloat(css), unit };
}

function layerOf(css: string): Json | undefined {
  const parts = css.split(/\s+/);
  const inset = parts[0] === "inset";
  if (inset) parts.shift();
  const color = colorOf(parts.pop() ?? "");
  const [offsetX, offsetY, blur, spread] = parts.map(lengthOf);
  if (parts.length !== 4 || !color || !offsetX || !offsetY || !spread)
    return undefined;
  if (blur === undefined || blur.value < 0) return undefined;
  return { color, offsetX, offsetY, blur, spread, inset };
}

function shadowOf(css: string): Json | undefined {
  if (css === "none") return shadowOf(`0 0 0 0 ${CLEAR}`);
  const layers = css.split(/,\s*/).map(layerOf);
  if (layers.length > MOST_LAYERS) return undefined;
  const whole = layers.filter((layer) => layer !== undefined);
  return whole.length === layers.length ? whole : undefined;
}

function borderOf(css: string): Json | undefined {
  if (css === "none") return borderOf(`0 solid ${CLEAR}`);
  const [, size, style, ink = ""] = BORDER.exec(css) ?? [];
  const width = lengthOf(size);
  const color = colorOf(ink);
  if (!width || width.value < 0 || !style || !color) return undefined;
  return { color, width, style };
}

// A value written as CSS, as a design token file holds one of its type.
function parsed($type: Json | undefined, css: string): Json | undefined {
  if ($type === "color") return HEX.test(css) ? colorOf(css) : undefined;
  if ($type === "shadow") return shadowOf(css);
  if ($type === "border") return borderOf(css);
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

/** Whether a color as the scorecard lists it lets what is behind it show. */
export const isSeeThrough = (css = "") =>
  HEX.test(css) && css.length === 9 && !/ff$/i.test(css);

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
