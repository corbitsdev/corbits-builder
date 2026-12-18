import {
  imageDataUri,
  isSafeLinkUrl,
  resolveCssColor,
  type Assets,
  type Block,
  type Border,
  type Deck,
  type FreeElement,
  type FreeParagraph,
  type FreeRun,
  type Link,
  type ListItem,
  type Paint,
  type Radius,
  type RichText,
  type Run,
  type Shadow,
  type Slide,
  type Theme,
} from "./schema.ts";

// Self-contained 1280x720 HTML slide deck for the in-app viewer and Chromium print-to-PDF.

const POINT = 4 / 3;

const esc = (text: string) =>
  text.replace(/[&<>"']/g, (c) => `&#${String(c.charCodeAt(0))};`);

const styled = (parts: readonly string[]) => {
  const kept = parts.filter((part) => part !== "");
  return kept.length === 0 ? "" : ` style="${esc(kept.join(";"))}"`;
};

const href = (link: Link): string | undefined =>
  typeof link === "number"
    ? `#slide-${String(link + 1)}`
    : isSafeLinkUrl(link)
      ? link
      : undefined;

function linked(link: Link | undefined, inner: string) {
  const target = link === undefined ? undefined : href(link);
  return target === undefined ? inner : `<a href="${esc(target)}">${inner}</a>`;
}

function paintCss(theme: Theme, paint: Paint) {
  if (typeof paint === "string") return resolveCssColor(theme, paint);
  const stops = paint.stops
    .map(
      (stop) =>
        `${resolveCssColor(theme, stop.color, stop.opacity)} ${String(stop.at)}%`,
    )
    .join(",");
  if (paint.type === "radial") return `radial-gradient(circle,${stops})`;
  return `linear-gradient(${String(paint.angle ?? 180)}deg,${stops})`;
}

function textPaint(theme: Theme, paint: Paint) {
  if (typeof paint === "string")
    return [`color:${resolveCssColor(theme, paint)}`];
  return [
    `background:${paintCss(theme, paint)}`,
    "-webkit-background-clip:text",
    "background-clip:text",
    "color:transparent",
  ];
}

function decoration(run: { underline?: boolean; strike?: boolean }) {
  const lines = [];
  if (run.underline === true) lines.push("underline");
  if (run.strike === true) lines.push("line-through");
  return lines.length === 0 ? "" : `text-decoration:${lines.join(" ")}`;
}

function borderCss(theme: Theme, border: Border | undefined) {
  if (border === undefined) return "";
  const dash = { solid: "solid", dash: "dashed", dot: "dotted" }[
    border.dash ?? "solid"
  ];
  return `border:${String(border.width)}px ${dash} ${resolveCssColor(theme, border.color, border.opacity)}`;
}

function shadowCss(theme: Theme, shadow: Shadow | undefined) {
  if (shadow === undefined) return "";
  const { x, y, blur, color, opacity } = shadow;
  const spread = shadow.spread ?? 0;
  return `box-shadow:${String(x)}px ${String(y)}px ${String(blur)}px ${String(spread)}px ${resolveCssColor(theme, color, opacity)}`;
}

function radiusCss(radius: Radius | undefined) {
  if (radius === undefined) return "";
  const corners = typeof radius === "number" ? [radius] : radius;
  return `border-radius:${corners.map((corner) => `${String(corner)}px`).join(" ")}`;
}

function runHtml(theme: Theme, run: string | Run) {
  if (typeof run === "string") return esc(run);
  const style = styled([
    run.bold === true ? "font-weight:700" : "",
    run.italic === true ? "font-style:italic" : "",
    decoration(run),
    run.color === undefined ? "" : `color:${resolveCssColor(theme, run.color)}`,
    run.size === undefined ? "" : `font-size:${String(run.size * POINT)}px`,
  ]);
  return linked(run.link, `<span${style}>${esc(run.text)}</span>`);
}

function richHtml(theme: Theme, text: RichText) {
  if (typeof text === "string") return esc(text);
  return text.map((run) => runHtml(theme, run)).join("");
}

function listHtml(
  theme: Theme,
  items: readonly ListItem[],
  ordered: boolean,
): string {
  const tag = ordered ? "ol" : "ul";
  const rows = items.map((item) => {
    if (typeof item === "string" || Array.isArray(item))
      return `<li>${richHtml(theme, item)}</li>`;
    const nested = listHtml(theme, item.items, item.ordered ?? ordered);
    return `<li>${richHtml(theme, item.text)}${nested}</li>`;
  });
  return `<${tag}>${rows.join("")}</${tag}>`;
}

function blocksHtml(theme: Theme, assets: Assets, blocks: readonly Block[]) {
  const drawn = blocks.map((block) => {
    if (block.type === "paragraph")
      return `<p>${richHtml(theme, block.text)}</p>`;
    if (block.type === "list")
      return listHtml(theme, block.items, block.ordered ?? false);
    const fit = block.fit ?? "contain";
    return `<img class="fill" src="${imageDataUri(assets, block.image)}" style="object-fit:${fit}" alt="">`;
  });
  return `<div class="blocks">${drawn.join("")}</div>`;
}

const titled = (title: string) => `<h1>${esc(title)}</h1>`;

function placedHtml(
  theme: Theme,
  assets: Assets,
  slide: Exclude<Slide, { layout: "free" }>,
) {
  switch (slide.layout) {
    case "title":
    case "section": {
      const subtitle =
        slide.subtitle === undefined || slide.subtitle === ""
          ? ""
          : `<p class="subtitle">${esc(slide.subtitle)}</p>`;
      return `${titled(slide.title)}${subtitle}`;
    }
    case "content":
      return titled(slide.title) + blocksHtml(theme, assets, slide.body);
    case "two-column":
      return `${titled(slide.title)}<div class="columns">${blocksHtml(theme, assets, slide.left)}${blocksHtml(theme, assets, slide.right)}</div>`;
    case "comparison": {
      const column = ({ heading, body }: { heading: string; body: Block[] }) =>
        `<div class="column"><h2>${esc(heading)}</h2>${blocksHtml(theme, assets, body)}</div>`;
      return `${titled(slide.title)}<div class="columns">${column(slide.left)}${column(slide.right)}</div>`;
    }
    case "image": {
      const caption =
        slide.caption === undefined || slide.caption === ""
          ? ""
          : `<p class="caption">${esc(slide.caption)}</p>`;
      const title = slide.title === undefined ? "" : titled(slide.title);
      const fit = slide.fit ?? "contain";
      return `${title}<img class="fill" src="${imageDataUri(assets, slide.image)}" style="object-fit:${fit}" alt="">${caption}`;
    }
    case "blank":
      return blocksHtml(theme, assets, slide.body);
  }
}

function placedBox(element: {
  x: number;
  y: number;
  w: number;
  h: number;
  rotation?: number;
  opacity?: number;
}) {
  return [
    "position:absolute",
    `left:${String(element.x)}px`,
    `top:${String(element.y)}px`,
    `width:${String(element.w)}px`,
    `height:${String(element.h)}px`,
    element.rotation === undefined
      ? ""
      : `transform:rotate(${String(element.rotation)}deg)`,
    element.opacity === undefined ? "" : `opacity:${String(element.opacity)}`,
  ];
}

function freeRunHtml(theme: Theme, run: string | FreeRun) {
  if (typeof run === "string") return esc(run);
  const style = styled([
    run.font === undefined ? "" : `font-family:${JSON.stringify(run.font)}`,
    run.size === undefined ? "" : `font-size:${String(run.size)}px`,
    run.weight === undefined ? "" : `font-weight:${String(run.weight)}`,
    run.italic === true ? "font-style:italic" : "",
    decoration(run),
    ...(run.color === undefined ? [] : textPaint(theme, run.color)),
    run.letterSpacing === undefined
      ? ""
      : `letter-spacing:${String(run.letterSpacing)}px`,
  ]);
  return linked(run.link, `<span${style}>${esc(run.text)}</span>`);
}

function freeParagraphHtml(theme: Theme, paragraph: FreeParagraph) {
  const style = styled([
    `text-align:${paragraph.align ?? "left"}`,
    paragraph.lineHeight === undefined
      ? ""
      : `line-height:${String(paragraph.lineHeight)}px`,
    `margin:${String(paragraph.spaceBefore ?? 0)}px 0 ${String(paragraph.spaceAfter ?? 0)}px`,
  ]);
  const runs = paragraph.runs.map((run) => freeRunHtml(theme, run)).join("");
  return `<p${style}>${runs === "" ? "<br>" : runs}</p>`;
}

function freeShapeHtml(
  theme: Theme,
  element: Extract<FreeElement, { type: "shape" }>,
  box: readonly string[],
  tag: (style: readonly string[], inner: string) => string,
) {
  if (element.geometry === "line") {
    const border = element.border ?? { width: 2, color: "text" };
    const { w, h } = element;
    const [x1, x2] = element.flip === "horizontal" ? [w, 0] : [0, w];
    const [y1, y2] = element.flip === "vertical" ? [h, 0] : [0, h];
    const dashes = {
      solid: "",
      dash: `${String(border.width * 3)} ${String(border.width * 2)}`,
      dot: `${String(border.width)} ${String(border.width)}`,
    }[border.dash ?? "solid"];
    const stroke = esc(resolveCssColor(theme, border.color, border.opacity));
    const line = `<svg width="${String(Math.max(w, 1))}" height="${String(Math.max(h, 1))}" style="overflow:visible"><line x1="${String(x1)}" y1="${String(y1)}" x2="${String(x2)}" y2="${String(y2)}" stroke="${stroke}" stroke-width="${String(border.width)}" stroke-dasharray="${dashes}"/></svg>`;
    return tag([...box, shadowCss(theme, element.shadow)], line);
  }
  return tag(
    [
      ...box,
      element.fill === undefined
        ? ""
        : `background:${paintCss(theme, element.fill)}`,
      borderCss(theme, element.border),
      shadowCss(theme, element.shadow),
      element.geometry === "ellipse" ? "border-radius:50%" : "",
      element.geometry === "roundRect" ? radiusCss(element.radius) : "",
    ],
    "",
  );
}

function freeHtml(theme: Theme, assets: Assets, element: FreeElement): string {
  if (element.type === "group") {
    const children = element.children
      .map((child) => freeHtml(theme, assets, child))
      .join("");
    const opacity =
      element.opacity === undefined ? "" : `opacity:${String(element.opacity)}`;
    return `<div${styled(["position:absolute", "inset:0", opacity])}>${children}</div>`;
  }
  const linkHref = element.link === undefined ? undefined : href(element.link);
  const tag = (style: readonly string[], inner: string) =>
    linkHref === undefined
      ? `<div${styled(style)}>${inner}</div>`
      : `<a href="${esc(linkHref)}"${styled(style)}>${inner}</a>`;
  const box = placedBox(element);
  if (element.type === "text") {
    const anchor = { top: "flex-start", middle: "center", bottom: "flex-end" }[
      element.anchor ?? "top"
    ];
    const insets = element.insets;
    return tag(
      [
        ...box,
        "display:flex",
        "flex-direction:column",
        `justify-content:${anchor}`,
        `white-space:${element.wrap === false ? "pre" : "pre-wrap"}`,
        "font-size:18px",
        insets === undefined
          ? ""
          : `padding:${String(insets.top)}px ${String(insets.right)}px ${String(insets.bottom)}px ${String(insets.left)}px`,
        element.fill === undefined
          ? ""
          : `background:${paintCss(theme, element.fill)}`,
        borderCss(theme, element.border),
        shadowCss(theme, element.shadow),
      ],
      element.paragraphs
        .map((paragraph) => freeParagraphHtml(theme, paragraph))
        .join(""),
    );
  }
  if (element.type === "shape") return freeShapeHtml(theme, element, box, tag);
  const { crop } = element;
  const picture =
    crop === undefined
      ? styled([
          "width:100%",
          "height:100%",
          `object-fit:${element.fit ?? "contain"}`,
        ])
      : styled([
          "position:absolute",
          `width:${String(100 / (1 - crop.left - crop.right))}%`,
          `height:${String(100 / (1 - crop.top - crop.bottom))}%`,
          `left:${String((-100 * crop.left) / (1 - crop.left - crop.right))}%`,
          `top:${String((-100 * crop.top) / (1 - crop.top - crop.bottom))}%`,
        ]);
  return tag(
    [
      ...box,
      "overflow:hidden",
      radiusCss(element.radius),
      borderCss(theme, element.border),
      shadowCss(theme, element.shadow),
    ],
    `<img src="${imageDataUri(assets, element.image)}"${picture} alt="">`,
  );
}

function slideHtml(deck: Deck, assets: Assets, slide: Slide, index: number) {
  const { theme } = deck;
  const free = slide.layout === "free";
  const background =
    free && slide.background !== undefined
      ? paintCss(theme, slide.background)
      : resolveCssColor(theme, "background");
  const drawn = free
    ? slide.elements.map((element) => freeHtml(theme, assets, element)).join("")
    : `<div class="placed ${slide.layout}">${placedHtml(theme, assets, slide)}</div>`;
  const logo =
    !free && theme.logo !== undefined
      ? `<img class="logo" src="${imageDataUri(assets, theme.logo)}" alt="">`
      : "";
  const footerParts = [
    deck.footer?.text ?? "",
    deck.footer?.slideNumbers === true ? String(index + 1) : "",
  ].filter((part) => part !== "");
  const footer =
    free || footerParts.length === 0
      ? ""
      : `<footer>${footerParts.map(esc).join(" · ")}</footer>`;
  const notes =
    slide.notes === undefined || slide.notes.trim() === ""
      ? ""
      : `<p class="notes">${esc(slide.notes)}</p>`;
  return `<section class="slide" id="slide-${String(index + 1)}"><div class="canvas"${styled([`background:${background}`])}>${drawn}${logo}${footer}</div></section>${notes}`;
}

const STYLE = `*{box-sizing:border-box}
body{margin:0;padding:12px 12px 0;background:#e9e9ee;font-family:system-ui,sans-serif}
.slide{position:relative;width:min(100%,1280px,calc((100vh - 64px)*16/9));aspect-ratio:16/9;margin:0 auto 12px;overflow:hidden;border-radius:6px;box-shadow:0 2px 12px rgba(0,0,0,.18)}
.canvas{position:absolute;top:0;left:0;width:1280px;height:720px;transform:scale(var(--scale,1));transform-origin:0 0;overflow:hidden;color:var(--text);font-family:var(--body),system-ui,sans-serif;font-size:27px;line-height:1.3}
.canvas p,.canvas ul,.canvas ol{margin:0}
.canvas a{color:inherit}
.placed{position:absolute;inset:0;padding:56px 80px 80px;display:flex;flex-direction:column;gap:28px}
.placed h1{margin:0;font-family:var(--heading),system-ui,sans-serif;font-size:43px;line-height:1.15;color:var(--text)}
.placed h2{margin:0 0 12px;font-family:var(--heading),system-ui,sans-serif;font-size:27px;color:var(--primary)}
.title,.section{justify-content:center}
.title{align-items:center;text-align:center}
.title h1,.section h1{font-size:59px}
.subtitle,.caption{color:var(--muted)}
.subtitle{font-size:27px}
.caption{font-size:19px;text-align:center}
.blocks{flex:1;min-height:0;display:flex;flex-direction:column;gap:12px}
.blocks ul,.blocks ol{padding-left:1.3em}
.blocks li::marker{color:var(--primary)}
.blocks ul ul,.blocks ol ol,.blocks ul ol,.blocks ol ul{font-size:.9em}
.columns{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:48px}
.column{display:flex;flex-direction:column}
.fill{flex:1;min-height:0;width:100%}
.logo{position:absolute;top:24px;right:32px;width:120px;height:48px;object-fit:contain}
footer{position:absolute;left:80px;right:80px;bottom:24px;font-size:16px;color:var(--muted);text-align:right}
.notes{width:min(100%,1280px);margin:0 auto 12px;color:#555;font-size:14px;white-space:pre-wrap}
nav{position:sticky;bottom:0;display:flex;align-items:center;justify-content:center;gap:12px;height:40px;background:#e9e9ee}
nav button{flex:none;font:inherit;font-size:14px}
.dots{display:flex;min-width:0;overflow-x:auto}
.dots button{width:24px;height:24px;padding:0;border:8px solid transparent;border-radius:50%;background:#777 padding-box;cursor:pointer}
.dots button[aria-current=true]{border-width:6px;background-color:#1b1b1f}
@media screen{.off,.off+.notes{display:none}}
@page{size:1280px 720px;margin:0}
@media print{
  body{padding:0;background:transparent;-webkit-print-color-adjust:exact;print-color-adjust:exact}
  .slide{width:1280px;height:720px;margin:0;border-radius:0;box-shadow:none;break-after:page;page-break-after:always}
  .slide:last-of-type{break-after:auto;page-break-after:auto}
  .canvas{transform:none}
  .notes,nav{display:none}
}`;

const SCRIPT = `const slides=[...document.querySelectorAll(".slide")],dots=[...document.querySelectorAll(".dots button")];
const [prev,next]=document.querySelectorAll(".step");
let at=0;
const fit=()=>slides[at].style.setProperty("--scale",slides[at].clientWidth/1280);
const show=(to)=>{
  at=Math.max(0,Math.min(to,slides.length-1));
  slides.forEach((slide,i)=>slide.classList.toggle("off",i!==at));
  dots.forEach((dot,i)=>dot.setAttribute("aria-current",i===at));
  prev.disabled=at===0;
  next.disabled=at===slides.length-1;
  dots[at].scrollIntoView({block:"nearest",inline:"nearest"});
  scrollTo(0,0);
  fit();
};
prev.onclick=()=>show(at-1);
next.onclick=()=>show(at+1);
dots.forEach((dot,i)=>{dot.onclick=()=>show(i)});
document.onkeydown=(e)=>{
  const step={ArrowLeft:-1,ArrowRight:1}[e.key];
  if(step&&!e.altKey&&!e.ctrlKey&&!e.metaKey)show(at+step);
};
document.onclick=(e)=>{
  const link=e.target.closest('a[href^="#slide-"]');
  if(!link)return;
  const idx=slides.findIndex((slide)=>"#"+slide.id===link.hash);
  if(idx===-1)return;
  e.preventDefault();
  show(idx);
};
new ResizeObserver(fit).observe(document.body);
show(0);`;

const escStyle = (css: string): string =>
  css.replace(/<\/style/gi, "<\\/style");

export function deckHtml(
  deck: Deck,
  assets: Assets,
  tokensCss?: string,
): string {
  const { colors, fonts } = deck.theme;
  const tokens = styled([
    ...Object.keys(colors).map(
      (name) => `--${name}:${resolveCssColor(deck.theme, name)}`,
    ),
    `--heading:${JSON.stringify(fonts.heading)}`,
    `--body:${JSON.stringify(fonts.body)}`,
  ]);
  const first = deck.slides[0];
  const title =
    first !== undefined && "title" in first && first.title !== undefined
      ? first.title
      : "Deck";
  const slides = deck.slides
    .map((slide, index) => slideHtml(deck, assets, slide, index))
    .join("\n");
  const dots = deck.slides
    .map((_, i) => `<button aria-label="Slide ${String(i + 1)}"></button>`)
    .join("");
  const extraTokens =
    tokensCss === undefined || tokensCss.trim() === ""
      ? ""
      : `<style>${escStyle(tokensCss)}</style>\n`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)}</title>
${extraTokens}<style>${escStyle(STYLE)}</style>
</head>
<body${tokens}>
${slides}
<nav aria-label="Slides"><button class="step">Previous</button><div class="dots">${dots}</div><button class="step">Next</button></nav>
<script>${SCRIPT}</script>
</body>
</html>
`;
}
