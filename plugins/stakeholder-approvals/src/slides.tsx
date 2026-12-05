import {
  freeElements,
  validateDeck,
  type Block,
  type Deck,
  type FreeElement,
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

type StageStyle = CSSProperties & Record<`--${string}`, string>;

type RunStyle = {
  text: string;
  bold?: boolean;
  weight?: number;
  italic?: boolean;
  underline?: boolean;
  strike?: boolean;
};

const hex = (color: string) => (color.startsWith("#") ? color : `#${color}`);

function luminance(color: string): number {
  const raw = color.slice(1);
  const channel = (at: number) => {
    const s = Number.parseInt(raw.slice(at, at + 2), 16) / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
}

const clampLight = (color: string, min: number, fallback: string) =>
  luminance(color) >= min ? color : fallback;
const clampDark = (color: string, max: number, fallback: string) =>
  luminance(color) <= max ? color : fallback;

// Dark-background decks can still declare dark brand tokens for primary/secondary;
// clamping by relative luminance keeps headings and subtitles legible on the stage.
function stageStyle(theme: Theme): StageStyle {
  const bg = hex(theme.colors.background);
  const primary = hex(theme.colors.primary);
  const secondary = hex(theme.colors.secondary);
  const accent = hex(theme.colors.accent);
  const rawText = hex(theme.colors.text);
  if (luminance(bg) < 0.25) {
    const brightPrimary = clampLight(primary, 0.35, "#38bdf8");
    return {
      fontFamily: theme.fonts.body,
      "--slide-bg": bg,
      "--slide-fg": clampLight(rawText, 0.55, "#f8fafc"),
      "--slide-heading": clampLight(primary, 0.55, "#f8fafc"),
      "--slide-heading-font": theme.fonts.heading,
      "--slide-subtitle": clampLight(secondary, 0.5, "#cbd5e1"),
      "--slide-accent": clampLight(accent, 0.25, brightPrimary),
      "--slide-column-heading": clampLight(accent, 0.35, brightPrimary),
      "--slide-column-bg": "rgba(255, 255, 255, 0.055)",
      "--slide-column-border": "rgba(255, 255, 255, 0.14)",
    };
  }
  return {
    fontFamily: theme.fonts.body,
    "--slide-bg": bg,
    "--slide-fg": clampDark(rawText, 0.35, "#0f172a"),
    "--slide-heading": clampDark(primary, 0.45, "#0f172a"),
    "--slide-heading-font": theme.fonts.heading,
    "--slide-subtitle": clampDark(secondary, 0.45, "#475569"),
    "--slide-accent": primary,
    "--slide-column-heading": clampDark(primary, 0.45, "#0284c7"),
    "--slide-column-bg": "rgba(15, 23, 42, 0.035)",
    "--slide-column-border": "rgba(15, 23, 42, 0.1)",
  };
}

function renderRuns(runs: readonly (string | RunStyle)[]): ReactNode {
  return runs.map((run, index) => {
    if (typeof run === "string") return run;
    let node: ReactNode = run.text;
    if (run.bold === true || (run.weight !== undefined && run.weight >= 600))
      node = <strong>{node}</strong>;
    if (run.italic === true) node = <em>{node}</em>;
    if (run.underline === true) node = <u>{node}</u>;
    if (run.strike === true) node = <s>{node}</s>;
    return <span key={index}>{node}</span>;
  });
}

function richText(value: RichText): ReactNode {
  return typeof value === "string" ? value : renderRuns(value);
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
  return ordered ? <ol>{rendered}</ol> : <ul>{rendered}</ul>;
}

function SlideBlocks({ blocks }: { blocks: readonly Block[] }) {
  if (blocks.length === 0) return null;
  return (
    <div className={styles.body}>
      {blocks.map((block, index) => {
        if (block.type === "paragraph")
          return <p key={index}>{richText(block.text)}</p>;
        if (block.type === "list")
          return (
            <List key={index} items={block.items} ordered={block.ordered} />
          );
        return null;
      })}
    </div>
  );
}

function SlideColumn({
  heading,
  blocks,
}: {
  heading?: string;
  blocks: readonly Block[];
}) {
  return (
    <div className={styles.column}>
      {heading !== undefined && (
        <h4 className={styles.columnHeading}>{heading}</h4>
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
          {renderRuns(paragraph.runs)}
        </p>,
      );
  }
  return paragraphs.length === 0 ? null : (
    <div className={styles.body}>{paragraphs}</div>
  );
}

function SlideContent({ slide }: { slide: Slide }) {
  if (slide.layout === "content" || slide.layout === "blank")
    return <SlideBlocks blocks={slide.body} />;
  if (slide.layout === "two-column")
    return (
      <div className={styles.columns}>
        <SlideColumn blocks={slide.left} />
        <SlideColumn blocks={slide.right} />
      </div>
    );
  if (slide.layout === "comparison")
    return (
      <div className={styles.columns}>
        <SlideColumn heading={slide.left.heading} blocks={slide.left.body} />
        <SlideColumn heading={slide.right.heading} blocks={slide.right.body} />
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
  const title = "title" in slide ? slide.title : undefined;
  const subtitle = "subtitle" in slide ? slide.subtitle : undefined;
  const caption = slide.layout === "image" ? slide.caption : undefined;
  return (
    <div
      className={styles.stage}
      style={stageStyle(theme)}
      data-slide-layout={slide.layout}
    >
      <div className={styles.accentBar} aria-hidden="true" />
      <div className={styles.canvas}>
        {(title !== undefined || subtitle !== undefined) && (
          <header className={styles.heading}>
            {slide.layout === "title" && (
              <span className={styles.kicker} aria-hidden="true" />
            )}
            {title !== undefined && <h3 className={styles.title}>{title}</h3>}
            {subtitle !== undefined && (
              <p className={styles.subtitle}>{subtitle}</p>
            )}
          </header>
        )}
        <SlideContent slide={slide} />
        {caption !== undefined && <p className={styles.caption}>{caption}</p>}
      </div>
      <footer className={styles.stageFooter}>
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
  const slide = shown !== null ? deck.slides[shown] : undefined;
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
  const validated = validateDeck(deck);
  return validated.ok ? validated.deck.slides.length : undefined;
}

/** Every slide of the package as a row of whole thumbnails; the one picked opens large in a dialog. */
export function DeckSlides({ deck }: { deck: Record<string, unknown> }) {
  const readable = useMemo(() => {
    const validated = validateDeck(deck);
    return validated.ok ? validated.deck : null;
  }, [deck]);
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
