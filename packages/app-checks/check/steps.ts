export const MAX_MOCKUP_SCRIPT_CHARS = 14_000;
export const MOBILE_CLIP_MAX_WIDTH = 420;

export const DEAD_CONTROLS_SCRIPT = `(() => {
  const name = (el) => el.dataset.testid || el.textContent.trim().replace(/\\s+/g, " ").slice(0, 40);
  const dead = [];
  const linked = new Set();
  for (const a of document.querySelectorAll('a[href^="#/"]')) {
    const [screen, state] = a.getAttribute("href").slice(2).split("/");
    linked.add(screen);
    const target = [...document.querySelectorAll("[data-screen]")].find((s) => s.dataset.screen === screen);
    if (!target) dead.push(name(a) + " links to #/" + screen + ", which has no data-screen");
    else if (state && !target.querySelector(":scope > [data-state='" + state + "']"))
      dead.push(name(a) + " links to state " + state + " of " + screen + ", which has no such data-state");
  }
  for (const s of document.querySelectorAll("[data-screen]"))
    if (s.dataset.screen && !linked.has(s.dataset.screen))
      dead.push("screen " + s.dataset.screen + " has no #/" + s.dataset.screen + " link to reach it (add <a href='#/" + s.dataset.screen + "'> in nav or another screen, or remove the orphan [data-screen])");
  for (const el of document.querySelectorAll("[data-open]:not([data-open=true]):not([data-open=false])"))
    if (document.getElementById(el.dataset.open)?.tagName !== "DIALOG")
      dead.push(name(el) + " opens #" + el.dataset.open + ", which is not a dialog");
  for (const el of document.querySelectorAll("[data-toast]"))
    if (!document.getElementById(el.dataset.toast))
      dead.push(name(el) + " shows toast #" + el.dataset.toast + ", which is missing");
  return [...new Set(dead)];
})()`;

interface PageFinding {
  kind: string;
  detail: string;
}

export interface TableSnapshot {
  index: number;
  label: string;
  rows: string[][];
}

export interface PageFacts {
  findings: PageFinding[];
  links: string[];
  scriptChars: number;
  tables: TableSnapshot[];
  visibleTableIndices: number[];
  visibleText: string;
}

interface BrowserCanvasContext {
  font: string;
  letterSpacing: string;
  measureText(text: string): { width: number };
}

interface BrowserNode {
  childNodes?: Iterable<BrowserNode>;
  nodeType: number;
  tagName?: string;
  textContent: string | null;
}

interface BrowserRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
  width: number;
  height: number;
}

interface BrowserStyle {
  appearance: string;
  backdropFilter: string;
  backgroundColor: string;
  borderLeftWidth: string;
  borderTopWidth: string;
  contain: string;
  display: string;
  filter: string;
  fontFamily: string;
  fontSize: string;
  fontWeight: string;
  letterSpacing: string;
  opacity: string;
  overflow: string;
  overflowX: string;
  overflowY: string;
  paddingLeft: string;
  paddingRight: string;
  perspective: string;
  position: string;
  textOverflow: string;
  transform: string;
  visibility: string;
  willChange: string;
}

interface BrowserElement extends BrowserNode {
  childNodes: Iterable<BrowserNode>;
  className: string | { baseVal: string };
  clientHeight: number;
  clientWidth: number;
  href?: string | { baseVal: string };
  innerText: string;
  multiple?: boolean;
  options?: ArrayLike<{ label: string }>;
  parentElement: BrowserElement | null;
  placeholder?: string;
  scrollHeight: number;
  scrollWidth: number;
  selectedIndex?: number;
  size?: number;
  tagName: string;
  textContent: string | null;
  type?: string;
  closest(selector: string): BrowserElement | null;
  contains(other: BrowserElement | null): boolean;
  getAttribute(name: string): string | null;
  getBoundingClientRect(): BrowserRect;
  getClientRects(): Iterable<BrowserRect>;
  matches(selector: string): boolean;
  querySelectorAll(selector: string): Iterable<BrowserElement>;
}

interface BrowserDocument {
  body: BrowserElement;
  documentElement: BrowserElement;
  createElement(tag: "canvas"): {
    getContext(kind: "2d"): BrowserCanvasContext | null;
  };
  elementFromPoint(x: number, y: number): BrowserElement | null;
  querySelectorAll(selector: string): Iterable<BrowserElement>;
}

// Evaluated inside headless Chrome via toString() so the browser check stays typechecked and readable.
const collectPageFacts = (
  doc: BrowserDocument,
  win: { innerWidth: number; innerHeight: number },
  loc: { href: string; origin: string },
  getStyle: (el: BrowserElement) => BrowserStyle,
  mobileMaxWidth: number,
): PageFacts => {
  const limit = 5;
  const findings: PageFinding[] = [];
  const counts: Record<string, number> = {};
  const add = (kind: string, detail: string) => {
    const next = (counts[kind] ?? 0) + 1;
    counts[kind] = next;
    if (next <= limit) findings.push({ kind, detail });
  };

  const describeEl = (el: BrowserElement): string => {
    const tag = el.tagName.toLowerCase();
    const id = el.getAttribute("data-testid");
    // Never read form values so password or secret inputs stay out of reports.
    let raw = "";
    if (tag === "input" || tag === "textarea") {
      raw = el.placeholder || el.getAttribute("aria-label") || "";
    } else {
      raw = el.innerText || el.getAttribute("aria-label") || "";
    }
    const text = raw.trim().replace(/\s+/g, " ").slice(0, 40);
    let label = tag;
    if (id) {
      label += `[${id}]`;
    } else if (typeof el.className === "string" && el.className.trim()) {
      const classes = el.className.trim().split(/\s+/).slice(0, 2).join(".");
      label += `.${classes}`;
    }
    if (text) label += ` "${text}"`;
    return label;
  };

  const isHidden = (el: BrowserElement): boolean => {
    for (
      let node: BrowserElement | null = el;
      node && node !== doc.documentElement;
      node = node.parentElement
    ) {
      const style = getStyle(node);
      if (
        style.display === "none" ||
        style.visibility === "hidden" ||
        Number(style.opacity) === 0
      )
        return true;
    }
    return false;
  };

  const isVisible = (el: BrowserElement): boolean => {
    if (isHidden(el)) return false;
    const rect = el.getBoundingClientRect();
    return rect.width > 0 && rect.height > 0;
  };

  const hasScrollableX = (
    el: BrowserElement,
    requireInViewport: boolean,
  ): boolean => {
    for (
      let node = el.parentElement;
      node && node !== doc.documentElement;
      node = node.parentElement
    ) {
      const style = getStyle(node);
      if (
        (style.overflowX === "auto" || style.overflowX === "scroll") &&
        node.scrollWidth > node.clientWidth + 2 &&
        (!requireInViewport ||
          node.getBoundingClientRect().right <= win.innerWidth + 2)
      )
        return true;
    }
    return false;
  };

  const hasFixedAncestor = (el: BrowserElement): boolean => {
    for (
      let node: BrowserElement | null = el;
      node && node !== doc.documentElement;
      node = node.parentElement
    ) {
      if (getStyle(node).position === "fixed") return true;
    }
    return false;
  };

  const paintedRect = (
    el: BrowserElement,
    rect: BrowserRect,
  ): BrowserRect | undefined => {
    let left = rect.left;
    let right = rect.right;
    let top = rect.top;
    let bottom = rect.bottom;
    for (
      let node = el.parentElement;
      node && node !== doc.documentElement;
      node = node.parentElement
    ) {
      const style = getStyle(node);
      const box = node.getBoundingClientRect();
      if (style.overflowX === "hidden" || style.overflowX === "clip") {
        left = Math.max(left, box.left);
        right = Math.min(right, box.right);
      }
      if (style.overflowY === "hidden" || style.overflowY === "clip") {
        top = Math.max(top, box.top);
        bottom = Math.min(bottom, box.bottom);
      }
      if (right <= left || bottom <= top) return undefined;
    }
    return {
      left,
      right,
      top,
      bottom,
      width: right - left,
      height: bottom - top,
    };
  };

  // Off-canvas drawers, menus, marquees and skip links are positioned or moved on purpose; content
  // inside a sideways-scrolling box may run past the screen edge.
  const isTucked = (el: BrowserElement, scrolling: boolean): boolean => {
    for (
      let node: BrowserElement | null = el;
      node && node !== doc.body;
      node = node.parentElement
    ) {
      const style = getStyle(node);
      if (
        style.position === "fixed" ||
        style.position === "absolute" ||
        style.position === "sticky" ||
        style.transform !== "none"
      )
        return true;
      if (scrolling && node !== el && style.overflowX !== "visible")
        return true;
    }
    return false;
  };

  const collectVisibleText = (): string => {
    const ignored = new Set([
      "NOSCRIPT",
      "OPTGROUP",
      "OPTION",
      "SCRIPT",
      "SELECT",
      "STYLE",
    ]);
    const isElementNode = (node: BrowserNode): node is BrowserElement =>
      node.nodeType === 1 && typeof node.tagName === "string";
    const walk = (el: BrowserElement): string => {
      if (el.tagName === "BR") return " ";
      if (ignored.has(el.tagName) || isHidden(el)) return "";
      const style = getStyle(el);
      if (style.display !== "contents") {
        const rect = el.getBoundingClientRect();
        if (rect.width <= 0 || rect.height <= 0) return "";
      }
      const inline = style.display.startsWith("inline");
      let out = "";
      for (const child of el.childNodes) {
        if (child.nodeType === 3) {
          if (child.textContent) out += child.textContent;
        } else if (isElementNode(child)) {
          out += walk(child);
        }
      }
      if (inline) return out;
      return ` ${out} `;
    };
    return walk(doc.body).replace(/\s+/g, " ").trim().toLowerCase();
  };

  const checkScrollOverflow = (visibleAll: BrowserElement[]) => {
    const docWidth = doc.documentElement.scrollWidth;
    if (docWidth <= win.innerWidth + 1) return;
    const wide: { el: BrowserElement; right: number; width: number }[] = [];
    for (const el of visibleAll) {
      if (hasFixedAncestor(el) || hasScrollableX(el, true)) continue;
      const rect = paintedRect(el, el.getBoundingClientRect());
      if (!rect || rect.right <= win.innerWidth + 1) continue;
      wide.push({ el, right: rect.right, width: rect.width });
      if (wide.length >= 60) break;
    }
    wide.sort((a, b) => b.right - a.right || b.width - a.width);
    const wrappers = new Set([
      "article",
      "body",
      "footer",
      "header",
      "main",
      "nav",
      "section",
    ]);
    let specific = wide.filter((item) => {
      if (wrappers.has(item.el.tagName.toLowerCase())) return false;
      return !wide.some(
        (other) =>
          other.el !== item.el &&
          !wrappers.has(other.el.tagName.toLowerCase()) &&
          other.el.contains(item.el),
      );
    });
    if (specific.length === 0) specific = wide;
    const top = specific.slice(0, 3);
    if (top.length === 0) {
      add(
        "scroll",
        `content is ${docWidth}px wide in a ${win.innerWidth}px viewport`,
      );
      return;
    }
    const names = top
      .map(
        (item) =>
          `${describeEl(item.el)} (width ${Math.round(item.width)}px, right ${Math.round(item.right)}px)`,
      )
      .join(", ");
    add(
      "scroll",
      `content is ${docWidth}px wide in a ${win.innerWidth}px viewport; widest: ${names}`,
    );
  };

  const checkSvgOverflow = () => {
    const hasOverflow = [...doc.querySelectorAll("svg")].some((svg) => {
      if (svg.parentElement?.closest("svg") || isHidden(svg)) return false;
      const svgStyle = getStyle(svg);
      if (svgStyle.position === "fixed") return false;
      const rawRect = svg.getBoundingClientRect();
      if (rawRect.width <= 0 || rawRect.height <= 0) return false;
      if (hasScrollableX(svg, false)) return false;
      const rect = paintedRect(svg, rawRect);
      if (!rect) return false;
      let seekContainingBlock = svgStyle.position === "absolute";
      let scrollsY = false;
      for (
        let node = svg.parentElement;
        node && node !== doc.documentElement;
        node = node.parentElement
      ) {
        const style = getStyle(node);
        if (
          (style.overflowY === "auto" || style.overflowY === "scroll") &&
          node.scrollHeight > node.clientHeight + 2
        )
          scrollsY = true;
        if (seekContainingBlock) {
          if (style.position === "static" && style.transform === "none")
            continue;
          seekContainingBlock = false;
        }
        if (
          node.tagName.toLowerCase() !== "body" &&
          style.display !== "inline" &&
          style.display !== "contents"
        ) {
          const box = node.getBoundingClientRect();
          if (box.width > 0) {
            if (rect.right > box.right + 4 || rect.left < box.left - 4)
              return true;
            if (
              !scrollsY &&
              box.height > 0 &&
              (rect.bottom > box.bottom + 4 || rect.top < box.top - 4)
            )
              return true;
          }
        }
        if (style.position === "fixed" || style.position === "absolute") break;
      }
      return false;
    });
    if (hasOverflow)
      add("svg overflow", "an SVG extends past its container bounds");
  };

  const checkClippedMobile = () => {
    if (win.innerWidth > mobileMaxWidth) return;
    const skippedTypes = new Set([
      "button",
      "checkbox",
      "color",
      "file",
      "hidden",
      "image",
      "radio",
      "range",
      "reset",
      "submit",
    ]);
    let measureCtx: BrowserCanvasContext | null | undefined;
    const measureTextWidth = (text: string, style: BrowserStyle): number => {
      if (measureCtx === undefined)
        measureCtx = doc.createElement("canvas").getContext("2d");
      if (!measureCtx) return 0;
      measureCtx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      measureCtx.letterSpacing = "0px";
      if (style.letterSpacing && style.letterSpacing !== "normal")
        measureCtx.letterSpacing = style.letterSpacing;
      return measureCtx.measureText(text).width;
    };

    const checkFormClip = (el: BrowserElement, tag: string) => {
      const style = getStyle(el);
      if (style.textOverflow === "ellipsis") return;
      let label = "";
      if (tag === "select") {
        if (
          el.options &&
          el.selectedIndex !== undefined &&
          el.selectedIndex >= 0
        ) {
          const option = el.options[el.selectedIndex];
          if (option && option.label) label = option.label.trim();
        }
      } else {
        const inputType = el.type?.toLowerCase();
        if (inputType && skippedTypes.has(inputType)) return;
        if (!el.matches(":placeholder-shown")) return;
        if (el.placeholder) label = el.placeholder.trim();
      }
      if (!label) return;
      const padLeft = Number.parseFloat(style.paddingLeft) || 0;
      const padRight = Number.parseFloat(style.paddingRight) || 0;
      // Single-row native selects reserve space for the dropdown indicator inside the content box.
      let arrowReserve = 0;
      if (
        tag === "select" &&
        !el.multiple &&
        !(el.size && el.size > 1) &&
        style.appearance !== "none"
      )
        arrowReserve = 18;
      const usable = Math.max(
        0,
        el.clientWidth - padLeft - padRight - arrowReserve,
      );
      const textWidth = measureTextWidth(label, style);
      if (textWidth > usable + 2) {
        add(
          "clipped mobile",
          `${describeEl(el)} clips "${label}" (${Math.round(textWidth)}px text in ${Math.round(usable)}px box)`,
        );
      }
    };

    const targets = doc.querySelectorAll(
      "button, h1, h2, h3, h4, h5, h6, [role=heading], select, input, textarea, [role=button], [role=combobox]",
    );
    for (const el of targets) {
      const rawRect = el.getBoundingClientRect();
      if (rawRect.width <= 1 && rawRect.height <= 1) continue;
      if (rawRect.width === 0 || rawRect.height === 0) continue;
      if (isHidden(el) || hasScrollableX(el, true)) continue;
      const rect = paintedRect(el, rawRect);
      if (!rect) continue;
      let offCanvas = false;
      for (
        let node: BrowserElement | null = el;
        node && node !== doc.documentElement;
        node = node.parentElement
      ) {
        const style = getStyle(node);
        if (
          style.position === "fixed" ||
          style.position === "absolute" ||
          style.transform !== "none"
        ) {
          const box = node.getBoundingClientRect();
          if (
            box.right <= 0 ||
            box.left >= win.innerWidth ||
            box.bottom <= 0 ||
            (style.position === "fixed" && box.top >= win.innerHeight)
          ) {
            offCanvas = true;
            break;
          }
        }
      }
      if (offCanvas) continue;
      if (rect.left < -2 || rect.right > win.innerWidth + 2) {
        add(
          "clipped mobile",
          `${describeEl(el)} extends past the phone viewport`,
        );
        continue;
      }
      const tag = el.tagName.toLowerCase();
      if (tag === "textarea") continue;
      if (tag === "input" || tag === "select") {
        checkFormClip(el, tag);
        continue;
      }
      const style = getStyle(el);
      if (
        el.scrollWidth > el.clientWidth + 2 &&
        rect.left + el.scrollWidth > win.innerWidth + 2 &&
        style.textOverflow !== "ellipsis" &&
        style.overflowX === "visible"
      ) {
        add(
          "clipped mobile",
          `${describeEl(el)} overflows past the phone viewport`,
        );
      }
    }
  };

  const checkTextLayout = (visibleAll: BrowserElement[]) => {
    const texts = visibleAll
      .filter((el) => {
        if (isTucked(el, false)) return false;
        for (const node of el.childNodes) {
          if (node.nodeType === 3 && (node.textContent?.trim().length ?? 0) > 1)
            return true;
        }
        return false;
      })
      .slice(0, 400);

    for (const el of texts) {
      const rect = el.getBoundingClientRect();
      if (
        (rect.right <= 0 ||
          rect.left >= win.innerWidth - 1 ||
          rect.left < -2 ||
          rect.right > win.innerWidth + 2) &&
        !isTucked(el, true)
      )
        add("off screen", `${describeEl(el)} runs past the edge of the screen`);
    }

    for (let i = 0; i < texts.length; i++) {
      const first = texts[i];
      if (!first) continue;
      // Line boxes, so two inline runs wrapping across the same lines do not count.
      const boxesA = [...first.getClientRects()];
      for (let j = i + 1; j < texts.length; j++) {
        const second = texts[j];
        if (!second || first.contains(second) || second.contains(first))
          continue;
        const hit = [...second.getClientRects()].some((b) =>
          boxesA.some((a) => {
            const w = Math.min(a.right, b.right) - Math.max(a.left, b.left);
            const h = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top);
            return (
              w > 0 &&
              h > 0 &&
              w * h > 0.25 * Math.min(a.width * a.height, b.width * b.height)
            );
          }),
        );
        if (hit)
          add("overlap", `${describeEl(first)} overlaps ${describeEl(second)}`);
      }
    }
  };

  const checkControlSpill = (visibleAll: BrowserElement[]) => {
    const isBoxed = (el: BrowserElement): boolean => {
      const style = getStyle(el);
      return (
        (style.backgroundColor !== "rgba(0, 0, 0, 0)" &&
          style.backgroundColor !== "transparent") ||
        Number.parseFloat(style.borderTopWidth) > 0 ||
        Number.parseFloat(style.borderLeftWidth) > 0
      );
    };
    const controls = visibleAll.filter(
      (el) =>
        el.matches(
          "button, input, select, textarea, [role=button], [role=combobox]",
        ) && !isTucked(el, false),
    );
    for (const el of controls) {
      let box = el.parentElement;
      while (box && box !== doc.body && !isBoxed(box)) box = box.parentElement;
      if (!box || box === doc.body || getStyle(box).overflow !== "visible")
        continue;
      const rect = el.getBoundingClientRect();
      const bounds = box.getBoundingClientRect();
      if (
        rect.left < bounds.left - 2 ||
        rect.right > bounds.right + 2 ||
        rect.bottom > bounds.bottom + 2
      )
        add(
          "spills out",
          `${describeEl(el)} extends outside ${describeEl(box)}`,
        );
    }
  };

  const checkNavigation = () => {
    const navs = [...doc.querySelectorAll("nav, [role=navigation]")].filter(
      isVisible,
    );
    navs.sort(
      (a, b) =>
        [...b.querySelectorAll("a")].length -
        [...a.querySelectorAll("a")].length,
    );
    const mainNav = navs[0];
    if (!mainNav) return;

    // A link counts as shown when a click at its centre lands on it, so a box that clips it or a
    // layer over it hides it. Links off the screen, such as in a closed drawer, are left out.
    const navLinks = [...mainNav.querySelectorAll("a")].filter(isVisible);
    const onScreen = navLinks.filter((anchor) => {
      const rect = anchor.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      return x >= 0 && x < win.innerWidth && y >= 0 && y < win.innerHeight;
    });
    const shown = onScreen.filter((anchor) =>
      [...anchor.getClientRects()].some((rect) =>
        anchor.contains(
          doc.elementFromPoint(
            rect.left + rect.width / 2,
            rect.top + rect.height / 2,
          ),
        ),
      ),
    );
    if (onScreen.length >= 2 && shown.length < 2) {
      let why = "";
      if (getStyle(mainNav).position === "fixed") {
        for (
          let node = mainNav.parentElement;
          node && node !== doc.documentElement;
          node = node.parentElement
        ) {
          const style = getStyle(node);
          const trapProps: [string, string][] = [
            ["backdrop-filter", style.backdropFilter],
            ["filter", style.filter],
            ["transform", style.transform],
            ["perspective", style.perspective],
            ["contain", style.contain],
            ["will-change", style.willChange],
          ];
          const traps: string[] = [];
          for (const [prop, val] of trapProps) {
            if (val && val !== "none" && val !== "auto" && val !== "normal")
              traps.push(`${prop}: ${val}`);
          }
          if (traps.length > 0) {
            let cls = "";
            if (typeof node.className === "string" && node.className.trim())
              cls = `.${node.className.trim().split(/ +/).join(".")}`;
            why = `; it is position: fixed inside ${node.tagName.toLowerCase()}${cls}, whose ${traps.join(", ")} makes that element the box it is placed and sized in, so keep those off the navigation's ancestors`;
            break;
          }
        }
      }
      add(
        "navigation",
        `${describeEl(mainNav)} shows ${shown.length} of its ${onScreen.length} links on screen; it is ${Math.round(mainNav.getBoundingClientRect().height)}px tall${why}`,
      );
    }

    if (win.innerWidth >= 1024 && getStyle(mainNav).position !== "fixed") {
      const heading = [...doc.querySelectorAll("main h1, h1")].find(isVisible);
      if (heading) {
        const navRect = mainNav.getBoundingClientRect();
        const headingRect = heading.getBoundingClientRect();
        if (navRect.top > headingRect.bottom)
          add(
            "navigation",
            `${describeEl(mainNav)} starts below the page heading ${describeEl(heading)}`,
          );
      }
    }
  };

  const collectTables = (): {
    tables: TableSnapshot[];
    visibleTableIndices: number[];
  } => {
    const snapshots: TableSnapshot[] = [];
    const visibleTableIndices: number[] = [];
    const tableEls = [...doc.querySelectorAll("table")];
    for (let i = 0; i < tableEls.length; i++) {
      const table = tableEls[i];
      if (!table || !isVisible(table)) continue;
      visibleTableIndices.push(i);
      if (win.innerWidth <= mobileMaxWidth) continue;
      let rowEls = [...table.querySelectorAll("tbody tr")];
      if (rowEls.length === 0) {
        rowEls = [...table.querySelectorAll("tr")].filter(
          (row) => !row.closest("thead"),
        );
      }
      const rows: string[][] = [];
      for (const row of rowEls) {
        if (!isVisible(row)) continue;
        const cells: string[] = [];
        for (const cell of row.querySelectorAll("td, th")) {
          const text = cell.innerText.trim().replace(/\s+/g, " ").toLowerCase();
          if (text.length >= 3 && !cells.includes(text)) {
            cells.push(text);
            if (cells.length >= 8) break;
          }
        }
        if (cells.length > 0) {
          rows.push(cells);
          if (rows.length >= 5) break;
        }
      }
      if (rows.length > 0)
        snapshots.push({ index: i, label: describeEl(table), rows });
    }
    return { tables: snapshots, visibleTableIndices };
  };

  if (doc.body.innerText.trim().length === 0)
    add("blank", "the page shows no text");

  const visibleAll = [...doc.body.querySelectorAll("*")].filter(isVisible);
  const visibleText = collectVisibleText();
  checkScrollOverflow(visibleAll);
  checkSvgOverflow();
  checkClippedMobile();
  checkTextLayout(visibleAll);
  checkControlSpill(visibleAll);
  checkNavigation();
  const { tables, visibleTableIndices } = collectTables();

  // Inline SVG <a href="..."> exposes href as SVGAnimatedString ({ baseVal }), not a string.
  const links = [...doc.querySelectorAll("a[href]")]
    .map((anchor) => {
      let href = "";
      if (typeof anchor.href === "string") href = anchor.href;
      else if (anchor.href) href = anchor.href.baseVal;
      return new URL(href, loc.href);
    })
    .filter((url) => url.origin === loc.origin)
    .map((url) => url.pathname + url.hash);

  const scriptChars = [...doc.querySelectorAll("script")].reduce(
    (total, script) => {
      if (script.type) {
        const kind = script.type.trim();
        if (
          kind &&
          !/^(?:(?:text|application)\/(?:x-)?(?:java|ecma)script|module)$/i.test(
            kind,
          )
        )
          return total;
      }
      if (!script.textContent) return total;
      return total + script.textContent.length;
    },
    0,
  );

  return {
    findings,
    links,
    scriptChars,
    tables,
    visibleTableIndices,
    visibleText,
  };
};

export const PAGE_FACTS_SCRIPT = `(${collectPageFacts.toString()})(document, window, location, getComputedStyle, ${MOBILE_CLIP_MAX_WIDTH})`;

export function findHiddenMobileTables(
  desktopTables: TableSnapshot[],
  mobileVisibleText: string,
  visibleTableIndices: number[] = [],
): TableSnapshot[] {
  const stillVisible = new Set(visibleTableIndices);
  const hidden: TableSnapshot[] = [];
  for (const table of desktopTables) {
    if (stillVisible.has(table.index)) continue;
    let matchedRows = 0;
    for (const row of table.rows) {
      let matchedCells = 0;
      for (const cell of row) {
        if (mobileVisibleText.includes(cell)) matchedCells++;
      }
      if (matchedCells >= Math.min(2, row.length)) matchedRows++;
    }
    if (matchedRows < Math.min(2, table.rows.length)) hidden.push(table);
  }
  return hidden;
}

// A command's output when it failed, cut to the end where the failure is, or undefined when it
// passed.
export async function failedCommand(
  command: string[],
  env: Record<string, string> = {},
): Promise<string | undefined> {
  const step = Bun.spawn(command, {
    env: Object.assign({}, process.env, env),
    stdout: "pipe",
    stderr: "pipe",
  });
  const output =
    (await new Response(step.stdout).text()) +
    (await new Response(step.stderr).text());
  if ((await step.exited) === 0) return undefined;
  return output.slice(-3000);
}

// One of the project's own package.json scripts.
export const failedScript = (script: string) =>
  failedCommand(["bun", "run", script]);

/**
 * The interface requirements (IR-n) the requirements list that a design's DESIGN.md never names. A
 * design made without a requirements document, or from one with no interface requirements, has
 * none to cover.
 */
export function uncoveredRequirements(
  requirements: string | undefined,
  design: string,
): string[] {
  const section = requirements
    ?.split(/^## Interface requirements/m)[1]
    ?.split(/^## /m)[0];
  const ids = [...new Set(section?.match(/\bIR-\d+\b/g))];
  return ids.filter((id) => !new RegExp(`\\b${id}\\b`).test(design));
}
