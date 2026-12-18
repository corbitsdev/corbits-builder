import { type } from "arktype";

const Hex = /^#?[0-9a-fA-F]{6}$/;

const SAFE_LINK_SCHEMES = new Set(["http:", "https:", "mailto:"]);

export function isSafeLinkUrl(value: string): boolean {
  if (!/^(?:https?:\/\/|mailto:)/i.test(value)) return false;
  try {
    const parsed = new URL(value);
    if (!SAFE_LINK_SCHEMES.has(parsed.protocol)) return false;
    if (parsed.protocol === "mailto:") return value.length > "mailto:".length;
    return true;
  } catch {
    return false;
  }
}

const SafeUrl = type("string > 0").narrow((value, ctx) =>
  isSafeLinkUrl(value)
    ? true
    : ctx.mustBe("an http://, https://, or mailto: URL"),
);

const scopes = type
  .scope({
    hex: Hex,
    colorName:
      "'primary' | 'secondary' | 'accent' | 'background' | 'text' | 'muted'",
    color: "hex | colorName",
    safeUrl: SafeUrl,
    link: "safeUrl | number.integer >= 0",
    assetRef: { path: "string > 0" },
    stop: {
      color: "color",
      at: "0 <= number <= 100",
      "opacity?": "0 <= number <= 1",
    },
    linearGradient: {
      type: "'linear'",
      "angle?": "number",
      stops: "stop[] >= 2",
    },
    radialGradient: {
      type: "'radial'",
      stops: "stop[] >= 2",
    },
    paint: "color | linearGradient | radialGradient",
    border: {
      width: "number > 0",
      color: "color",
      "opacity?": "0 <= number <= 1",
      "dash?": "'solid' | 'dash' | 'dot'",
    },
    shadow: {
      x: "number",
      y: "number",
      blur: "number >= 0",
      "spread?": "number",
      color: "color",
      "opacity?": "0 <= number <= 1",
    },
    radius: [
      "number >= 0",
      "|",
      ["number >= 0", "number >= 0", "number >= 0", "number >= 0"],
    ],
    insets: {
      top: "number >= 0",
      right: "number >= 0",
      bottom: "number >= 0",
      left: "number >= 0",
    },
    crop: {
      top: "0 <= number < 1",
      right: "0 <= number < 1",
      bottom: "0 <= number < 1",
      left: "0 <= number < 1",
    },
    run: {
      text: "string",
      "bold?": "boolean",
      "italic?": "boolean",
      "underline?": "boolean",
      "strike?": "boolean",
      "color?": "color",
      "size?": "number > 0",
      "link?": "link",
    },
    richText: "string | (string | run)[]",
    nestedListItem: {
      text: "richText",
      items: "listItem[]",
      "ordered?": "boolean",
    },
    listItem: "richText | nestedListItem",
    paragraphBlock: {
      type: "'paragraph'",
      text: "richText",
    },
    listBlock: {
      type: "'list'",
      "ordered?": "boolean",
      items: "listItem[] >= 1",
    },
    imageBlock: {
      type: "'image'",
      image: "assetRef",
      "fit?": "'contain' | 'cover'",
    },
    block: "paragraphBlock | listBlock | imageBlock",
    freeRun: {
      text: "string",
      "font?": "string > 0",
      "size?": "number > 0",
      "weight?": "number > 0",
      "italic?": "boolean",
      "underline?": "boolean",
      "strike?": "boolean",
      "color?": "paint",
      "letterSpacing?": "number",
      "link?": "link",
    },
    freeParagraph: {
      runs: "(string | freeRun)[]",
      "align?": "'left' | 'center' | 'right' | 'justify'",
      "lineHeight?": "number > 0",
      "spaceBefore?": "number >= 0",
      "spaceAfter?": "number >= 0",
    },
    freeText: {
      type: "'text'",
      x: "number",
      y: "number",
      w: "number > 0",
      h: "number > 0",
      paragraphs: "freeParagraph[]",
      "anchor?": "'top' | 'middle' | 'bottom'",
      "wrap?": "boolean",
      "insets?": "insets",
      "fill?": "paint",
      "border?": "border",
      "shadow?": "shadow",
      "rotation?": "number",
      "opacity?": "0 <= number <= 1",
      "link?": "link",
    },
    freeShape: {
      type: "'shape'",
      geometry: "'rect' | 'ellipse' | 'roundRect' | 'line'",
      x: "number",
      y: "number",
      w: "number >= 0",
      h: "number >= 0",
      "fill?": "paint",
      "border?": "border",
      "radius?": "radius",
      "flip?": "'horizontal' | 'vertical'",
      "shadow?": "shadow",
      "rotation?": "number",
      "opacity?": "0 <= number <= 1",
      "link?": "link",
    },
    freeImage: {
      type: "'image'",
      x: "number",
      y: "number",
      w: "number > 0",
      h: "number > 0",
      image: "assetRef",
      "fit?": "'fill' | 'contain' | 'cover'",
      "crop?": "crop",
      "radius?": "radius",
      "border?": "border",
      "shadow?": "shadow",
      "rotation?": "number",
      "opacity?": "0 <= number <= 1",
      "link?": "link",
    },
    freeGroup: {
      type: "'group'",
      children: "freeElement[]",
      "opacity?": "0 <= number <= 1",
    },
    freeElement: "freeText | freeShape | freeImage | freeGroup",
    titleSlide: {
      layout: "'title'",
      title: "string > 0",
      "subtitle?": "string",
      "notes?": "string",
    },
    sectionSlide: {
      layout: "'section'",
      title: "string > 0",
      "subtitle?": "string",
      "notes?": "string",
    },
    contentSlide: {
      layout: "'content'",
      title: "string > 0",
      body: "block[] >= 1",
      "notes?": "string",
    },
    twoColumnSlide: {
      layout: "'two-column'",
      title: "string > 0",
      left: "block[] >= 1",
      right: "block[] >= 1",
      "notes?": "string",
    },
    comparisonColumn: {
      heading: "string > 0",
      body: "block[] >= 1",
    },
    comparisonSlide: {
      layout: "'comparison'",
      title: "string > 0",
      left: "comparisonColumn",
      right: "comparisonColumn",
      "notes?": "string",
    },
    imageSlide: {
      layout: "'image'",
      image: "assetRef",
      "title?": "string",
      "caption?": "string",
      "fit?": "'contain' | 'cover'",
      "notes?": "string",
    },
    blankSlide: {
      layout: "'blank'",
      body: "block[] >= 1",
      "notes?": "string",
    },
    freeSlide: {
      layout: "'free'",
      elements: "freeElement[]",
      "background?": "paint",
      "notes?": "string",
    },
    slide:
      "titleSlide | sectionSlide | contentSlide | twoColumnSlide | comparisonSlide | imageSlide | blankSlide | freeSlide",
    theme: {
      colors: {
        primary: "hex",
        secondary: "hex",
        accent: "hex",
        background: "hex",
        text: "hex",
        muted: "hex",
      },
      fonts: {
        heading: "string > 0",
        body: "string > 0",
      },
      "logo?": "assetRef",
    },
    footer: {
      "text?": "string",
      "slideNumbers?": "boolean",
    },
    deck: {
      theme: "theme",
      "footer?": "footer",
      slides: "slide[] >= 1",
    },
  })
  .export();

export type Deck = typeof scopes.deck.infer;
export type Theme = typeof scopes.theme.infer;
export type Slide = typeof scopes.slide.infer;
export type Block = typeof scopes.block.infer;
export type RichText = typeof scopes.richText.infer;
export type Run = typeof scopes.run.infer;
export type ListItem = typeof scopes.listItem.infer;
export type AssetRef = typeof scopes.assetRef.infer;
export type Link = typeof scopes.link.infer;
export type Paint = typeof scopes.paint.infer;
export type Border = typeof scopes.border.infer;
export type Shadow = typeof scopes.shadow.infer;
export type Radius = typeof scopes.radius.infer;
export type FreeElement = typeof scopes.freeElement.infer;
export type FreeParagraph = typeof scopes.freeParagraph.infer;
export type FreeRun = typeof scopes.freeRun.infer;

export type Assets = ReadonlyMap<string, Uint8Array<ArrayBuffer>>;

export interface DeckIssue {
  path: string;
  message: string;
}

export function validateDeck(
  input: unknown,
): { ok: true; deck: Deck } | { ok: false; issues: DeckIssue[] } {
  const result = scopes.deck(input);
  if (result instanceof type.errors) {
    return {
      ok: false,
      issues: result.map((problem) => ({
        path: problem.path.length > 0 ? problem.path.join(".") : "deck",
        message: problem.message,
      })),
    };
  }
  return { ok: true, deck: result };
}

export function assetKey(ref: AssetRef): string {
  return ref.path;
}

function collectBlockAssets(blocks: readonly Block[], out: AssetRef[]): void {
  for (const block of blocks) {
    if (block.type === "image") out.push(block.image);
  }
}

function collectFreeAssets(
  elements: readonly FreeElement[],
  out: AssetRef[],
): void {
  for (const element of elements) {
    if (element.type === "image") out.push(element.image);
    else if (element.type === "group") collectFreeAssets(element.children, out);
  }
}

export function assetUses(deck: Deck): AssetRef[] {
  const refs: AssetRef[] = [];
  if (deck.theme.logo !== undefined) refs.push(deck.theme.logo);
  for (const slide of deck.slides) {
    if (slide.layout === "image") refs.push(slide.image);
    else if (slide.layout === "content" || slide.layout === "blank")
      collectBlockAssets(slide.body, refs);
    else if (slide.layout === "two-column") {
      collectBlockAssets(slide.left, refs);
      collectBlockAssets(slide.right, refs);
    } else if (slide.layout === "comparison") {
      collectBlockAssets(slide.left.body, refs);
      collectBlockAssets(slide.right.body, refs);
    } else if (slide.layout === "free") {
      collectFreeAssets(slide.elements, refs);
    }
  }
  return refs;
}

function hasBytes(
  bytes: Uint8Array,
  offset: number,
  sig: readonly number[],
): boolean {
  if (bytes.length < offset + sig.length) return false;
  return sig.every((byte, idx) => bytes[offset + idx] === byte);
}

export function imageMime(bytes: Uint8Array): string | undefined {
  if (hasBytes(bytes, 0, [0x89, 0x50, 0x4e, 0x47])) return "image/png";
  if (hasBytes(bytes, 0, [0xff, 0xd8, 0xff])) return "image/jpeg";
  if (hasBytes(bytes, 0, [0x47, 0x49, 0x46])) return "image/gif";
  if (
    hasBytes(bytes, 0, [0x52, 0x49, 0x46, 0x46]) &&
    hasBytes(bytes, 8, [0x57, 0x45, 0x42, 0x50])
  )
    return "image/webp";
  return undefined;
}

export function checkAssets(deck: Deck, assets: Assets): DeckIssue[] {
  const issues: DeckIssue[] = [];
  const seen = new Set<string>();
  for (const ref of assetUses(deck)) {
    const key = assetKey(ref);
    if (seen.has(key)) continue;
    seen.add(key);
    const bytes = assets.get(key);
    if (bytes === undefined) {
      issues.push({ path: key, message: "image file not found in workspace" });
    } else if (imageMime(bytes) === undefined) {
      issues.push({
        path: key,
        message: "image must be a valid PNG, JPEG, GIF, or WebP file",
      });
    }
  }
  return issues;
}

export function resolveHex(theme: Theme, color: string): string {
  const named = Object.hasOwn(theme.colors, color)
    ? theme.colors[color as keyof Theme["colors"]]
    : color;
  return named.startsWith("#") ? named.slice(1) : named;
}

export function resolveCssColor(
  theme: Theme,
  color: string,
  opacity = 1,
): string {
  const hex = resolveHex(theme, color);
  if (opacity === 1) return `#${hex}`;
  const r = Number.parseInt(hex.slice(0, 2), 16);
  const g = Number.parseInt(hex.slice(2, 4), 16);
  const b = Number.parseInt(hex.slice(4, 6), 16);
  return `rgba(${String(r)},${String(g)},${String(b)},${String(opacity)})`;
}

export function imageDataUri(assets: Assets, ref: AssetRef): string {
  const bytes = assets.get(assetKey(ref));
  if (bytes === undefined)
    throw new Error(`${assetKey(ref)} was not loaded before rendering`);
  const mime = imageMime(bytes) ?? "image/png";
  return `data:${mime};base64,${Buffer.from(bytes).toString("base64")}`;
}
