import {
  freeElements,
  validateDeck,
  type Block,
  type Deck,
  type FreeElement,
  type FreeRun,
  type ListItem,
  type RichText,
  type Slide,
  type Theme,
} from "@corbits/slidedeck/deck";
import { Button } from "@corbits/react-ui";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@corbits/react-ui/ui/dialog";
import {
  useMemo,
  useState,
  type CSSProperties,
  type KeyboardEvent,
  type ReactNode,
} from "react";
import { Note } from "./notes.tsx";
import styles from "./slides.module.css";
import { text } from "./text.ts";

type SlidePalette = {
  isDark: boolean;
  background: string;
  text: string;
  heading: string;
  subtitle: string;
  accentBar: string;
  columnHeading: string;
  columnBg: string;
  columnBorder: string;
};

type Emphasis = {
  bold: boolean;
  italic: boolean;
  underline: boolean;
  strike: boolean;
};

type StageStyle = CSSProperties & Record<`--${string}`, string>;

function normalizeHex(color: string): string {
  if (color.startsWith("#")) return color;
  return `#${color}`;
}

function channelLuminance(channel: number): number {
  const srgb = channel / 255;
  if (srgb <= 0.03928) return srgb / 12.92;
  return ((srgb + 0.055) / 1.055) ** 2.4;
}

function relativeLuminance(hex: string): number {
  const raw = hex.slice(1);
  return (
    0.2126 * channelLuminance(Number.parseInt(raw.slice(0, 2), 16)) +
    0.7152 * channelLuminance(Number.parseInt(raw.slice(2, 4), 16)) +
    0.0722 * channelLuminance(Number.parseInt(raw.slice(4, 6), 16))
  );
}

function lightOnDark(color: string, minLum: number, fallback: string) {
  if (relativeLuminance(color) >= minLum) return color;
  return fallback;
}

function darkOnLight(color: string, maxLum: number, fallback: string) {
  if (relativeLuminance(color) <= maxLum) return color;
  return fallback;
}

// Dark-background decks can still declare dark brand tokens for primary/secondary;
// clamping by relative luminance keeps headings and subtitles legible on the stage.
function slidePalette(theme: Theme): SlidePalette {
  const background = normalizeHex(theme.colors.background);
  const primary = normalizeHex(theme.colors.primary);
  const secondary = normalizeHex(theme.colors.secondary);
  const accent = normalizeHex(theme.colors.accent);
  const rawText = normalizeHex(theme.colors.text);
  if (relativeLuminance(background) < 0.25) {
    const brightPrimary = lightOnDark(primary, 0.35, "#38bdf8");
    return {
      isDark: true,
      background,
      text: lightOnDark(rawText, 0.55, "#f8fafc"),
      heading: lightOnDark(primary, 0.55, "#f8fafc"),
      subtitle: lightOnDark(secondary, 0.5, "#cbd5e1"),
      accentBar: lightOnDark(accent, 0.25, brightPrimary),
      columnHeading: lightOnDark(accent, 0.35, brightPrimary),
      columnBg: "rgba(255, 255, 255, 0.055)",
      columnBorder: "rgba(255, 255, 255, 0.14)",
    };
  }
  return {
    isDark: false,
    background,
    text: darkOnLight(rawText, 0.35, "#0f172a"),
    heading: darkOnLight(primary, 0.45, "#0f172a"),
    subtitle: darkOnLight(secondary, 0.45, "#475569"),
    accentBar: primary,
    columnHeading: darkOnLight(primary, 0.45, "#0284c7"),
    columnBg: "rgba(15, 23, 42, 0.035)",
    columnBorder: "rgba(15, 23, 42, 0.1)",
  };
}

function readDeck(value: Record<string, unknown>): Deck | null {
  const validated = validateDeck(value);
  if (!validated.ok) return null;
  return validated.deck;
}

function stageStyle(theme: Theme, palette: SlidePalette): StageStyle {
  return {
    backgroundColor: palette.background,
    color: palette.text,
    fontFamily: theme.fonts.body,
    "--slide-bg": palette.background,
    "--slide-fg": palette.text,
    "--slide-heading": palette.heading,
    "--slide-subtitle": palette.subtitle,
    "--slide-accent": palette.accentBar,
    "--slide-column-bg": palette.columnBg,
    "--slide-column-border": palette.columnBorder,
  };
}

function emphasized(words: string, emphasis: Emphasis, key: number) {
  let node: ReactNode = words;
  if (emphasis.bold) node = <strong>{node}</strong>;
  if (emphasis.italic) node = <em>{node}</em>;
  if (emphasis.underline) node = <u>{node}</u>;
  if (emphasis.strike) node = <s>{node}</s>;
  return <span key={key}>{node}</span>;
}

function richText(value: RichText): ReactNode {
  if (typeof value === "string") return value;
  return value.map((run, index) => {
    if (typeof run === "string") return run;
    return emphasized(
      run.text,
      {
        bold: run.bold === true,
        italic: run.italic === true,
        underline: run.underline === true,
        strike: run.strike === true,
      },
      index,
    );
  });
}

function freeRuns(runs: readonly (string | FreeRun)[]): ReactNode {
  return runs.map((run, index) => {
    if (typeof run === "string") return run;
    return emphasized(
      run.text,
      {
        bold: run.weight !== undefined && run.weight >= 600,
        italic: run.italic === true,
        underline: run.underline === true,
        strike: run.strike === true,
      },
      index,
    );
  });
}

function List({
  items,
  ordered,
}: {
  items: readonly ListItem[];
  ordered: boolean;
}) {
  const rendered = items.map((item, index) => {
    if (typeof item === "string" || Array.isArray(item))
      return <li key={index}>{richText(item)}</li>;
    return (
      <li key={index}>
        {richText(item.text)}
        <List items={item.items} ordered={item.ordered ?? ordered} />
      </li>
    );
  });
  if (ordered) return <ol>{rendered}</ol>;
  return <ul>{rendered}</ul>;
}

function SlideBlock({ block }: { block: Block }) {
  if (block.type === "paragraph") return <p>{richText(block.text)}</p>;
  if (block.type === "list")
    return <List items={block.items} ordered={block.ordered} />;
  return null;
}

function SlideBlocks({ blocks }: { blocks: readonly Block[] }) {
  if (blocks.length === 0) return null;
  return (
    <div className={styles.body}>
      {blocks.map((block, index) => (
        <SlideBlock key={index} block={block} />
      ))}
    </div>
  );
}

function SlideColumn({
  heading,
  blocks,
  headingColor,
}: {
  heading?: string;
  blocks: readonly Block[];
  headingColor: string;
}) {
  return (
    <div className={styles.column}>
      {heading !== undefined && (
        <h4 className={styles.columnHeading} style={{ color: headingColor }}>
          {heading}
        </h4>
      )}
      <SlideBlocks blocks={blocks} />
    </div>
  );
}

function FreeText({ elements }: { elements: readonly FreeElement[] }) {
  const paragraphs: ReactNode[] = [];
  for (const [element, path] of freeElements(elements, [])) {
    if (element.type !== "text") continue;
    for (const [index, paragraph] of element.paragraphs.entries())
      paragraphs.push(
        <p key={`${path.join(".")}-${String(index)}`}>
          {freeRuns(paragraph.runs)}
        </p>,
      );
  }
  if (paragraphs.length === 0) return null;
  return <div className={styles.body}>{paragraphs}</div>;
}

function SlideContent({
  slide,
  headingColor,
}: {
  slide: Slide;
  headingColor: string;
}) {
  if (slide.layout === "content" || slide.layout === "blank")
    return <SlideBlocks blocks={slide.body} />;
  if (slide.layout === "two-column")
    return (
      <div className={styles.columns}>
        <SlideColumn blocks={slide.left} headingColor={headingColor} />
        <SlideColumn blocks={slide.right} headingColor={headingColor} />
      </div>
    );
  if (slide.layout === "comparison")
    return (
      <div className={styles.columns}>
        <SlideColumn
          heading={slide.left.heading}
          blocks={slide.left.body}
          headingColor={headingColor}
        />
        <SlideColumn
          heading={slide.right.heading}
          blocks={slide.right.body}
          headingColor={headingColor}
        />
      </div>
    );
  if (slide.layout === "free") return <FreeText elements={slide.elements} />;
  return null;
}

function SlideCanvas({
  slide,
  theme,
  footer,
}: {
  slide: Slide;
  theme: Theme;
  footer: string;
}) {
  const palette = slidePalette(theme);
  let title: string | undefined;
  if ("title" in slide) title = slide.title;
  let subtitle: string | undefined;
  if ("subtitle" in slide) subtitle = slide.subtitle;
  let caption: string | undefined;
  if (slide.layout === "image") caption = slide.caption;
  let tone = "light";
  if (palette.isDark) tone = "dark";
  return (
    <div
      className={styles.stage}
      style={stageStyle(theme, palette)}
      data-slide-layout={slide.layout}
      data-slide-tone={tone}
    >
      <div
        className={styles.accentBar}
        style={{ backgroundColor: palette.accentBar }}
        aria-hidden="true"
      />
      <div className={styles.canvas}>
        {(title !== undefined || subtitle !== undefined) && (
          <header className={styles.heading}>
            {slide.layout === "title" && (
              <span
                className={styles.kicker}
                style={{ backgroundColor: palette.accentBar }}
                aria-hidden="true"
              />
            )}
            {title !== undefined && (
              <h3
                className={styles.title}
                style={{
                  color: palette.heading,
                  fontFamily: theme.fonts.heading,
                }}
              >
                {title}
              </h3>
            )}
            {subtitle !== undefined && (
              <p
                className={styles.subtitle}
                style={{ color: palette.subtitle }}
              >
                {subtitle}
              </p>
            )}
          </header>
        )}
        <SlideContent slide={slide} headingColor={palette.columnHeading} />
        {caption !== undefined && (
          <p className={styles.caption} style={{ color: palette.subtitle }}>
            {caption}
          </p>
        )}
      </div>
      <footer
        className={styles.stageFooter}
        style={{ color: palette.subtitle }}
      >
        <span>{footer}</span>
      </footer>
    </div>
  );
}

// One slide large over the page; Previous, Next and the arrow keys step through the deck.
function SlideDialog({
  deck,
  shown,
  onShow,
}: {
  deck: Deck;
  shown: number | null;
  onShow: (index: number | null) => void;
}) {
  const total = deck.slides.length;
  let slide: Slide | undefined;
  if (shown !== null) slide = deck.slides[shown];
  const step = (by: number) => {
    if (shown === null) return;
    const next = shown + by;
    if (next < 0 || next >= total) return;
    onShow(next);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key === "ArrowLeft") step(-1);
    if (event.key === "ArrowRight") step(1);
  };
  return (
    <Dialog
      open={shown !== null}
      onOpenChange={(open) => {
        if (!open) onShow(null);
      }}
    >
      <DialogContent
        className={styles.dialog}
        aria-describedby={undefined}
        onKeyDown={onKeyDown}
      >
        <DialogHeader className={styles.viewerHeader}>
          <DialogTitle>{text.package.slides}</DialogTitle>
          {shown !== null && (
            <span className={styles.count} aria-live="polite">
              {text.package.shownOf(shown + 1, total)}
            </span>
          )}
        </DialogHeader>
        {slide !== undefined && shown !== null && (
          <>
            <DialogBody>
              <SlideCanvas
                slide={slide}
                theme={deck.theme}
                footer={text.package.position(shown + 1, total)}
              />
            </DialogBody>
            <DialogFooter className={styles.pager}>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={shown === 0}
                onClick={() => step(-1)}
              >
                <ChevronLeft aria-hidden="true" />
                {text.package.previous}
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                disabled={shown === total - 1}
                onClick={() => step(1)}
              >
                {text.package.next}
                <ChevronRight aria-hidden="true" />
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** How many slides a package's deck has, or undefined when the deck cannot be read. */
export function slideTotal(deck: Record<string, unknown>): number | undefined {
  return readDeck(deck)?.slides.length;
}

/** Every slide of the package as a row of whole thumbnails; the one picked opens large in a dialog. */
export function DeckSlides({ deck }: { deck: Record<string, unknown> }) {
  const readable = useMemo(() => readDeck(deck), [deck]);
  const [shown, setShown] = useState<number | null>(null);
  if (readable === null) return <Note>{text.package.unreadable}</Note>;
  const total = readable.slides.length;
  return (
    <div className={styles.thumbs} data-slot="approval-package-slides">
      {readable.slides.map((slide, index) => (
        <button
          key={index}
          type="button"
          className={styles.thumb}
          aria-label={text.package.slideCount(index + 1, total)}
          onClick={() => setShown(index)}
        >
          <span className={styles.thumbScale} aria-hidden="true">
            <SlideCanvas
              slide={slide}
              theme={readable.theme}
              footer={text.package.position(index + 1, total)}
            />
          </span>
        </button>
      ))}
      <SlideDialog deck={readable} shown={shown} onShow={setShown} />
    </div>
  );
}
