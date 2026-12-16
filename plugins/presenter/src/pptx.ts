import PptxGenJS from "pptxgenjs";
import {
  imageDataUri,
  resolveHex,
  type Assets,
  type Block,
  type Border,
  type Deck,
  type FreeElement,
  type Link,
  type ListItem,
  type Paint,
  type RichText,
  type Run,
  type Slide,
  type Theme,
} from "./schema.ts";

const PX_PER_IN = 96;
const PX_TO_PT = 0.75;
const SLIDE_W = 1280 / PX_PER_IN;
const SLIDE_H = 720 / PX_PER_IN;
const MARGIN_X = 80 / PX_PER_IN;
const FULL_W = SLIDE_W - MARGIN_X * 2;
const CONTENT_TOP = 136 / PX_PER_IN;
const CONTENT_H = SLIDE_H - CONTENT_TOP - 72 / PX_PER_IN;
const COL_GAP = 48 / PX_PER_IN;
const COL_W = (FULL_W - COL_GAP) / 2;

const px = (value: number) => value / PX_PER_IN;

function paintHex(theme: Theme, paint: Paint): string {
  if (typeof paint === "string") return resolveHex(theme, paint);
  const first = paint.stops[0];
  return first === undefined
    ? resolveHex(theme, "background")
    : resolveHex(theme, first.color);
}

function paintFill(
  theme: Theme,
  paint: Paint | undefined,
  opacity?: number,
): PptxGenJS.ShapeFillProps | undefined {
  if (paint === undefined) return undefined;
  const stopOpacity =
    typeof paint === "string" ? undefined : paint.stops[0]?.opacity;
  const effective = opacity ?? stopOpacity;
  const transparency =
    effective === undefined || effective >= 1
      ? undefined
      : Math.round((1 - effective) * 100);
  return { color: paintHex(theme, paint), transparency };
}

function toHyperlink(
  link: Link | undefined,
): PptxGenJS.HyperlinkProps | undefined {
  if (link === undefined) return undefined;
  return typeof link === "number" ? { slide: link + 1 } : { url: link };
}

function toLine(
  theme: Theme,
  border: Border | undefined,
): PptxGenJS.ShapeLineProps | undefined {
  if (border === undefined) return undefined;
  const dashType = { solid: "solid", dash: "dash", dot: "sysDot" }[
    border.dash ?? "solid"
  ] as "solid" | "dash" | "sysDot";
  return {
    color: resolveHex(theme, border.color),
    width: border.width * PX_TO_PT,
    dashType,
    transparency:
      border.opacity === undefined
        ? undefined
        : Math.round((1 - border.opacity) * 100),
  };
}

function richRuns(
  theme: Theme,
  text: RichText,
  defaults: PptxGenJS.TextPropsOptions,
): PptxGenJS.TextProps[] {
  if (typeof text === "string") return [{ text, options: defaults }];
  return text.map((part: string | Run) => {
    if (typeof part === "string") return { text: part, options: defaults };
    return {
      text: part.text,
      options: {
        ...defaults,
        bold: part.bold ?? defaults.bold,
        italic: part.italic ?? defaults.italic,
        underline:
          part.underline === true ? { style: "sng" } : defaults.underline,
        strike: part.strike ?? defaults.strike,
        color:
          part.color === undefined
            ? defaults.color
            : resolveHex(theme, part.color),
        fontSize: part.size ?? defaults.fontSize,
        hyperlink: toHyperlink(part.link),
      },
    };
  });
}

function listRuns(
  theme: Theme,
  items: readonly ListItem[],
  ordered: boolean,
  level: number,
  base: PptxGenJS.TextPropsOptions,
): PptxGenJS.TextProps[] {
  const out: PptxGenJS.TextProps[] = [];
  for (const item of items) {
    const text =
      typeof item === "string" || Array.isArray(item) ? item : item.text;
    const runs = richRuns(theme, text, {
      ...base,
      fontSize: level > 0 ? 16 : 18,
    });
    const first = runs[0];
    if (first !== undefined) {
      first.options = {
        ...first.options,
        bullet: ordered ? { type: "number" } : true,
        indentLevel: level,
      };
    }
    const last = runs[runs.length - 1];
    if (last !== undefined) last.options = { ...last.options, breakLine: true };
    out.push(...runs);
    if (typeof item !== "string" && !Array.isArray(item)) {
      out.push(
        ...listRuns(
          theme,
          item.items,
          item.ordered ?? ordered,
          level + 1,
          base,
        ),
      );
    }
  }
  return out;
}

interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

function addBlocks(
  slide: PptxGenJS.Slide,
  theme: Theme,
  assets: Assets,
  blocks: readonly Block[],
  box: Box,
): void {
  if (blocks.length === 0) return;
  const gap = 0.16;
  const bandH = (box.h - gap * (blocks.length - 1)) / blocks.length;
  const base: PptxGenJS.TextPropsOptions = {
    fontFace: theme.fonts.body,
    fontSize: 18,
    color: resolveHex(theme, "text"),
  };
  for (let i = 0; i < blocks.length; i += 1) {
    const block = blocks[i];
    if (block === undefined) continue;
    const y = box.y + i * (bandH + gap);
    if (block.type === "paragraph") {
      slide.addText(richRuns(theme, block.text, base), {
        x: box.x,
        y,
        w: box.w,
        h: bandH,
        valign: "top",
        margin: 0,
      });
    } else if (block.type === "list") {
      slide.addText(
        listRuns(theme, block.items, block.ordered ?? false, 0, base),
        { x: box.x, y, w: box.w, h: bandH, valign: "top", margin: 0 },
      );
    } else {
      slide.addImage({
        data: imageDataUri(assets, block.image),
        x: box.x,
        y,
        w: box.w,
        h: bandH,
        sizing: { type: block.fit ?? "contain", w: box.w, h: bandH },
      });
    }
  }
}

function addTitle(slide: PptxGenJS.Slide, theme: Theme, title: string): void {
  slide.addText(title, {
    x: MARGIN_X,
    y: px(48),
    w: FULL_W,
    h: px(72),
    fontFace: theme.fonts.heading,
    fontSize: 32,
    bold: true,
    color: resolveHex(theme, "text"),
    valign: "top",
    margin: 0,
  });
}

function addTitleOrSection(
  slide: PptxGenJS.Slide,
  theme: Theme,
  spec: Extract<Slide, { layout: "title" | "section" }>,
): void {
  const align = spec.layout === "title" ? "center" : "left";
  slide.addText(spec.title, {
    x: MARGIN_X,
    y: px(220),
    w: FULL_W,
    h: px(160),
    fontFace: theme.fonts.heading,
    fontSize: 44,
    bold: true,
    color: resolveHex(theme, "text"),
    align,
    valign: "bottom",
    margin: 0,
  });
  if (spec.subtitle !== undefined && spec.subtitle !== "") {
    slide.addText(spec.subtitle, {
      x: MARGIN_X,
      y: px(400),
      w: FULL_W,
      h: px(90),
      fontFace: theme.fonts.body,
      fontSize: 20,
      color: resolveHex(theme, "muted"),
      align,
      valign: "top",
      margin: 0,
    });
  }
}

function addImageSlide(
  slide: PptxGenJS.Slide,
  theme: Theme,
  assets: Assets,
  spec: Extract<Slide, { layout: "image" }>,
): void {
  const title =
    spec.title !== undefined && spec.title !== "" ? spec.title : undefined;
  const caption =
    spec.caption !== undefined && spec.caption !== ""
      ? spec.caption
      : undefined;
  if (title !== undefined) addTitle(slide, theme, title);
  const top = title !== undefined ? CONTENT_TOP : px(56);
  const imgH = SLIDE_H - top - (caption !== undefined ? px(110) : px(72));
  slide.addImage({
    data: imageDataUri(assets, spec.image),
    x: MARGIN_X,
    y: top,
    w: FULL_W,
    h: imgH,
    sizing: { type: spec.fit ?? "contain", w: FULL_W, h: imgH },
  });
  if (caption !== undefined) {
    slide.addText(caption, {
      x: MARGIN_X,
      y: SLIDE_H - px(96),
      w: FULL_W,
      h: px(36),
      fontFace: theme.fonts.body,
      fontSize: 14,
      color: resolveHex(theme, "muted"),
      align: "center",
      margin: 0,
    });
  }
}

function addPlacedSlide(
  slide: PptxGenJS.Slide,
  theme: Theme,
  assets: Assets,
  spec: Exclude<Slide, { layout: "free" }>,
): void {
  switch (spec.layout) {
    case "title":
    case "section":
      addTitleOrSection(slide, theme, spec);
      return;
    case "content":
      addTitle(slide, theme, spec.title);
      addBlocks(slide, theme, assets, spec.body, {
        x: MARGIN_X,
        y: CONTENT_TOP,
        w: FULL_W,
        h: CONTENT_H,
      });
      return;
    case "two-column":
      addTitle(slide, theme, spec.title);
      addBlocks(slide, theme, assets, spec.left, {
        x: MARGIN_X,
        y: CONTENT_TOP,
        w: COL_W,
        h: CONTENT_H,
      });
      addBlocks(slide, theme, assets, spec.right, {
        x: MARGIN_X + COL_W + COL_GAP,
        y: CONTENT_TOP,
        w: COL_W,
        h: CONTENT_H,
      });
      return;
    case "comparison": {
      addTitle(slide, theme, spec.title);
      const headingH = px(44);
      for (const [col, x] of [
        [spec.left, MARGIN_X],
        [spec.right, MARGIN_X + COL_W + COL_GAP],
      ] as const) {
        slide.addText(col.heading, {
          x,
          y: CONTENT_TOP,
          w: COL_W,
          h: headingH,
          fontFace: theme.fonts.heading,
          fontSize: 20,
          bold: true,
          color: resolveHex(theme, "primary"),
          margin: 0,
        });
        addBlocks(slide, theme, assets, col.body, {
          x,
          y: CONTENT_TOP + headingH + 0.1,
          w: COL_W,
          h: CONTENT_H - headingH - 0.1,
        });
      }
      return;
    }
    case "image":
      addImageSlide(slide, theme, assets, spec);
      return;
    case "blank":
      addBlocks(slide, theme, assets, spec.body, {
        x: MARGIN_X,
        y: px(56),
        w: FULL_W,
        h: SLIDE_H - px(128),
      });
  }
}

function addFreeText(
  slide: PptxGenJS.Slide,
  theme: Theme,
  el: Extract<FreeElement, { type: "text" }>,
): void {
  const runs: PptxGenJS.TextProps[] = [];
  for (let pIdx = 0; pIdx < el.paragraphs.length; pIdx += 1) {
    const para = el.paragraphs[pIdx];
    if (para === undefined) continue;
    const isLastPara = pIdx === el.paragraphs.length - 1;
    for (let rIdx = 0; rIdx < para.runs.length; rIdx += 1) {
      const run = para.runs[rIdx];
      if (run === undefined) continue;
      const breakLine = !isLastPara && rIdx === para.runs.length - 1;
      if (typeof run === "string") {
        runs.push({
          text: run,
          options: {
            fontFace: theme.fonts.body,
            fontSize: 18 * PX_TO_PT,
            color: resolveHex(theme, "text"),
            align: para.align ?? "left",
            breakLine,
          },
        });
      } else {
        runs.push({
          text: run.text,
          options: {
            fontFace: run.font ?? theme.fonts.body,
            fontSize: (run.size ?? 18) * PX_TO_PT,
            bold: run.weight !== undefined ? run.weight >= 600 : undefined,
            italic: run.italic,
            underline: run.underline === true ? { style: "sng" } : undefined,
            strike: run.strike,
            color:
              run.color === undefined
                ? resolveHex(theme, "text")
                : paintHex(theme, run.color),
            charSpacing:
              run.letterSpacing === undefined
                ? undefined
                : run.letterSpacing * PX_TO_PT,
            align: para.align ?? "left",
            hyperlink: toHyperlink(run.link),
            breakLine,
          },
        });
      }
    }
  }
  const insets = el.insets;
  slide.addText(runs, {
    x: px(el.x),
    y: px(el.y),
    w: px(el.w),
    h: px(el.h),
    valign: el.anchor ?? "top",
    wrap: el.wrap ?? true,
    rotate: el.rotation,
    fill: paintFill(theme, el.fill, el.opacity),
    line: toLine(theme, el.border),
    margin:
      insets === undefined
        ? 0
        : [
            insets.top * PX_TO_PT,
            insets.right * PX_TO_PT,
            insets.bottom * PX_TO_PT,
            insets.left * PX_TO_PT,
          ],
    hyperlink: toHyperlink(el.link),
  });
}

function addFreeElement(
  pptx: PptxGenJS,
  slide: PptxGenJS.Slide,
  theme: Theme,
  assets: Assets,
  el: FreeElement,
): void {
  if (el.type === "group") {
    for (const child of el.children)
      addFreeElement(pptx, slide, theme, assets, child);
    return;
  }
  if (el.type === "text") {
    addFreeText(slide, theme, el);
    return;
  }
  if (el.type === "shape") {
    const shapeMap = {
      rect: pptx.ShapeType.rect,
      ellipse: pptx.ShapeType.ellipse,
      roundRect: pptx.ShapeType.roundRect,
      line: pptx.ShapeType.line,
    } as const;
    const radiusPx = typeof el.radius === "number" ? el.radius : el.radius?.[0];
    const minSide = Math.min(el.w, el.h);
    slide.addShape(shapeMap[el.geometry], {
      x: px(el.x),
      y: px(el.y),
      w: Math.max(px(el.w), 0.01),
      h: Math.max(px(el.h), 0.01),
      fill: paintFill(theme, el.fill, el.opacity),
      line: toLine(theme, el.border),
      rectRadius:
        el.geometry === "roundRect" && radiusPx !== undefined && minSide > 0
          ? Math.min(radiusPx / minSide, 0.5)
          : undefined,
      flipH: el.flip === "horizontal",
      flipV: el.flip === "vertical",
      rotate: el.rotation,
      hyperlink: toHyperlink(el.link),
    });
    return;
  }
  const sizingType =
    el.fit === "cover" || el.fit === "contain" ? el.fit : undefined;
  slide.addImage({
    data: imageDataUri(assets, el.image),
    x: px(el.x),
    y: px(el.y),
    w: px(el.w),
    h: px(el.h),
    rotate: el.rotation,
    hyperlink: toHyperlink(el.link),
    sizing:
      sizingType === undefined
        ? undefined
        : { type: sizingType, w: px(el.w), h: px(el.h) },
  });
}

function addChrome(
  slide: PptxGenJS.Slide,
  deck: Deck,
  assets: Assets,
  index: number,
): void {
  if (deck.theme.logo !== undefined) {
    slide.addImage({
      data: imageDataUri(assets, deck.theme.logo),
      x: SLIDE_W - px(152),
      y: px(24),
      w: px(120),
      h: px(48),
      sizing: { type: "contain", w: px(120), h: px(48) },
    });
  }
  const parts = [
    deck.footer?.text ?? "",
    deck.footer?.slideNumbers === true ? String(index + 1) : "",
  ].filter((part) => part !== "");
  if (parts.length > 0) {
    slide.addText(parts.join(" · "), {
      x: MARGIN_X,
      y: SLIDE_H - px(44),
      w: FULL_W,
      h: px(24),
      fontFace: deck.theme.fonts.body,
      fontSize: 12,
      color: resolveHex(deck.theme, "muted"),
      align: "right",
      margin: 0,
    });
  }
}

export async function writePptx(
  deck: Deck,
  assets: Assets,
): Promise<Uint8Array> {
  const pptx = new PptxGenJS();
  pptx.layout = "LAYOUT_WIDE";
  pptx.theme = {
    headFontFace: deck.theme.fonts.heading,
    bodyFontFace: deck.theme.fonts.body,
  };
  const first = deck.slides[0];
  if (first !== undefined && "title" in first && first.title !== undefined)
    pptx.title = first.title;

  for (let index = 0; index < deck.slides.length; index += 1) {
    const spec = deck.slides[index];
    if (spec === undefined) continue;
    const slide = pptx.addSlide();
    const bgHex =
      spec.layout === "free" && spec.background !== undefined
        ? paintHex(deck.theme, spec.background)
        : resolveHex(deck.theme, "background");
    slide.background = { color: bgHex };
    if (spec.layout === "free") {
      for (const el of spec.elements)
        addFreeElement(pptx, slide, deck.theme, assets, el);
    } else {
      addPlacedSlide(slide, deck.theme, assets, spec);
      addChrome(slide, deck, assets, index);
    }
    if (spec.notes !== undefined && spec.notes.trim() !== "")
      slide.addNotes(spec.notes);
  }

  const out = await pptx.write({ outputType: "uint8array" });
  if (out instanceof Uint8Array) return out;
  if (out instanceof ArrayBuffer) return new Uint8Array(out);
  throw new Error("pptxgenjs did not return binary output");
}
