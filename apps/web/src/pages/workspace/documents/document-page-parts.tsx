import { Button } from "@corbits/react-ui";
import { Menu, MenuItem, MenuTrigger } from "@corbits/react-ui/ui/menu";
import { ChevronRight, MessageSquare, TableOfContents } from "lucide-react";
import {
  useId,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Fault,
  MenuItemLabel,
  MenuPanel,
  MenuTooltip,
  uiIconClass,
} from "../../../components/primitives.tsx";
import { wording } from "../../../config.ts";
import {
  DocumentContents,
  type DocumentSection,
} from "./document-contents.tsx";
import type { PaneBarGroup } from "../pane-bar.tsx";
import {
  CARD_WIDTH,
  findPassageAt,
  type PageWriting,
  type PassageEnds,
  type PassagePlace,
} from "./document-passages.ts";
import styles from "./document-page.module.css";

export type PageSheetColumnProps = {
  pageColumn: RefObject<HTMLDivElement | null>;
  sheet: RefObject<HTMLElement | null>;
  title: string;
  writing: PageWriting | undefined;
  onResume: (() => void) | undefined;
  notes: ReactNode;
  ends: PassageEnds | null;
  onResize: ((id: string, range: Range) => void) | undefined;
  onResizeFrom: (side: "start" | "end", event: PointerEvent) => void;
  narrow: boolean;
  places: readonly PassagePlace[];
  openCardId: string | undefined;
  cardId: string;
  pressable: boolean;
  ranges: RefObject<Map<string, Range>>;
  onOpenFromMark: (event: MouseEvent) => void;
  onOpenFromKeys: (place: PassagePlace, button: HTMLButtonElement) => void;
  onPoint: (id: string | null) => void;
  children: ReactNode;
};

export function PageSheetColumn({
  pageColumn,
  sheet,
  title,
  writing,
  onResume,
  notes,
  ends,
  onResize,
  onResizeFrom,
  narrow,
  places,
  openCardId,
  cardId,
  pressable,
  ranges,
  onOpenFromMark,
  onOpenFromKeys,
  onPoint,
  children,
}: PageSheetColumnProps) {
  const pointAtMark = (event: MouseEvent<HTMLElement>) => {
    const hit = findPassageAt(
      places,
      ranges.current,
      event.clientX,
      event.clientY,
    );
    onPoint(hit?.place.id ?? null);
    event.currentTarget.toggleAttribute(
      "data-pointing",
      pressable && hit !== null,
    );
  };
  return (
    <div ref={pageColumn} className={styles.column}>
      {notes === undefined || notes === null ? null : (
        <div className={styles.notes}>{notes}</div>
      )}
      <article
        ref={sheet}
        className={styles.sheet}
        data-writing={writing}
        onClickCapture={onOpenFromMark}
        onPointerMove={pointAtMark}
        onPointerLeave={() => onPoint(null)}
      >
        <h1 className={styles.title}>{title}</h1>
        {children}
        {writing === "stopped" ? (
          <Fault onRetry={onResume}>{wording.documentViewer.stopped}</Fault>
        ) : null}
      </article>
      {ends === null || onResize === undefined ? null : (
        <PassageHandles ends={ends} onResizeFrom={onResizeFrom} />
      )}
      {narrow ? (
        <NarrowMarks
          places={places}
          openCardId={openCardId}
          cardId={cardId}
          onOpen={onOpenFromKeys}
        />
      ) : null}
    </div>
  );
}

export function PageSideColumn({
  files,
  contents,
  current,
  onOpen,
}: {
  files: PaneBarGroup;
  contents: readonly DocumentSection[];
  current: string | null;
  onOpen: (id: string) => void;
}) {
  const contentsId = `contents-${useId()}`;
  const [contentsOpen, setContentsOpen] = useState(true);
  const words = wording.documentViewer;
  return (
    <div className={styles.side}>
      <div className={styles.bar}>
        {contents.length === 0 ? null : (
          <>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className={`${styles.file} ${styles.contentsToggle}`}
              aria-label={words.contentsToggle}
              title={words.contentsToggle}
              aria-expanded={contentsOpen}
              aria-controls={contentsId}
              onClick={() => setContentsOpen(!contentsOpen)}
            >
              <ChevronRight aria-hidden="true" />
            </Button>
            <ContentsMenu
              contents={contents}
              current={current}
              onOpen={onOpen}
            />
          </>
        )}
        <FileActions files={files} />
      </div>
      {contents.length === 0 ? null : (
        <DocumentContents
          id={contentsId}
          open={contentsOpen}
          sections={contents}
          current={current}
          onOpen={onOpen}
        />
      )}
    </div>
  );
}

/**
 * Where the page leaves no room beside it for the contents, the same arrow opens them as a menu
 * under it. Only one of this and the folding arrow shows at a width, so each names what it opens.
 */
function ContentsMenu({
  contents,
  current,
  onOpen,
}: {
  contents: readonly DocumentSection[];
  current: string | null;
  onOpen: (id: string) => void;
}) {
  const words = wording.documentViewer;
  // A picked section takes focus and the scroll as the list's does; the menu handing focus back to
  // its button as it closes would scroll the page back up to it. Escape still returns it there.
  const picked = useRef(false);
  return (
    <Menu>
      <MenuTrigger asChild>
        <MenuTooltip label={words.contentsToggle} side="bottom">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className={`${styles.file} ${styles.contentsToggle} ${styles.contentsMenu}`}
            aria-label={words.contentsToggle}
          >
            <TableOfContents aria-hidden="true" />
          </Button>
        </MenuTooltip>
      </MenuTrigger>
      <MenuPanel
        align="start"
        side="bottom"
        aria-label={words.contentsLabel}
        onCloseAutoFocus={(event) => {
          if (picked.current) event.preventDefault();
          picked.current = false;
        }}
      >
        {contents.map((section) => (
          <MenuItem
            key={section.id}
            aria-current={section.id === current ? "location" : undefined}
            onSelect={() => {
              picked.current = true;
              onOpen(section.id);
            }}
          >
            <MenuItemLabel>
              {section.title}
              {section.commented ? (
                <MessageSquare
                  className={uiIconClass}
                  aria-label={words.commented}
                  role="img"
                />
              ) : null}
            </MenuItemLabel>
          </MenuItem>
        ))}
      </MenuPanel>
    </Menu>
  );
}

function PassageHandles({
  ends,
  onResizeFrom,
}: {
  ends: PassageEnds;
  onResizeFrom: (side: "start" | "end", event: PointerEvent) => void;
}) {
  return (["start", "end"] as const).map((side) => (
    <span
      key={side}
      className={styles.handle}
      data-side={side}
      data-slot="passage-handle"
      aria-hidden="true"
      style={{
        left: ends[side].x,
        top: ends[side].y,
        height: ends[side].height,
      }}
      onPointerDown={(event) => onResizeFrom(side, event)}
    />
  ));
}

function NarrowMarks({
  places,
  openCardId,
  cardId,
  onOpen,
}: {
  places: readonly PassagePlace[];
  openCardId: string | undefined;
  cardId: string;
  onOpen: (place: PassagePlace, button: HTMLButtonElement) => void;
}) {
  return places.map((place) => (
    <Button
      key={place.id}
      variant="ghost"
      size="icon"
      className={styles.mark}
      style={{ top: place.top }}
      aria-label={wording.documentViewer.passageNote(place.quote)}
      aria-haspopup="dialog"
      aria-expanded={openCardId === place.id}
      aria-controls={openCardId === place.id ? cardId : undefined}
      onClick={(event) => onOpen(place, event.currentTarget)}
    >
      <MessageSquare aria-hidden="true" />
    </Button>
  ));
}

export function NarrowPassageCard({
  openCard,
  cardRef,
  cardId,
  pointed,
  onPoint,
  onBlurAway,
  margin,
}: {
  openCard: PassagePlace;
  cardRef: RefObject<HTMLDivElement | null>;
  cardId: string;
  pointed: boolean;
  onPoint: (id: string | null) => void;
  onBlurAway: () => void;
  margin: (passage: PassagePlace, pointed: boolean) => ReactNode;
}) {
  return (
    <div
      key={openCard.id}
      ref={cardRef}
      className={styles.card}
      style={{ "--card-width": `${String(CARD_WIDTH)}px` } as CSSProperties}
      id={cardId}
      data-slot="document-margin-card"
      role="dialog"
      aria-label={wording.documentViewer.passageNote(openCard.quote)}
      tabIndex={-1}
      onPointerEnter={() => onPoint(openCard.id)}
      onPointerLeave={() => onPoint(null)}
      onBlur={(event) => {
        if (
          event.relatedTarget !== null &&
          !event.currentTarget.contains(event.relatedTarget)
        )
          onBlurAway();
      }}
    >
      {margin(openCard, pointed)}
    </div>
  );
}

export function PageMarginColumn({
  marginColumn,
  margin,
  narrow,
  places,
  marginItems,
  pointed,
  onPoint,
}: {
  marginColumn: RefObject<HTMLDivElement | null>;
  margin: ((passage: PassagePlace, pointed: boolean) => ReactNode) | undefined;
  narrow: boolean;
  places: readonly PassagePlace[];
  marginItems: RefObject<(HTMLDivElement | null)[]>;
  pointed: string | null;
  onPoint: (id: string | null) => void;
}) {
  return (
    <div ref={marginColumn} className={styles.margin}>
      {margin === undefined || narrow
        ? null
        : places.map((place, index) => (
            <div
              key={place.id}
              ref={(item) => {
                marginItems.current[index] = item;
              }}
              className={styles.marginItem}
              data-slot="document-margin-item"
              onPointerEnter={() => onPoint(place.id)}
              onPointerLeave={() => onPoint(null)}
            >
              {margin(place, pointed === place.id)}
            </div>
          ))}
    </div>
  );
}

/** Download, Share, and approval controls beside the page; status notes stay non-interactive. */
function FileActions({ files }: { files: PaneBarGroup }) {
  if (files.length === 0) return null;
  return (
    <div
      className={styles.files}
      role="group"
      aria-label={wording.documentViewer.file}
    >
      {files.map((action) => {
        const words =
          action.text === undefined ? null : <span>{action.text}</span>;
        if (
          action.menu === undefined &&
          (action.note === true || action.onSelect === undefined)
        ) {
          return (
            <span
              key={action.id}
              className={styles.fileNote}
              role="status"
              aria-label={action.label}
              title={action.label}
            >
              {action.icon}
              {words}
            </span>
          );
        }
        const button = (
          <Button
            key={action.id}
            type="button"
            variant="outline"
            size="sm"
            className={styles.file}
            // A menu's trigger is named by a tooltip that gives way to its menu.
            title={action.menu === undefined ? action.label : undefined}
            aria-label={action.label}
            disabled={action.disabled}
            {...(action.menu === undefined ? { onClick: action.onSelect } : {})}
            {...(action.onPrepare === undefined
              ? {}
              : {
                  onPointerEnter: action.onPrepare,
                  onFocus: action.onPrepare,
                })}
          >
            {action.menu === undefined ? action.icon : words}
            {action.menu === undefined ? words : action.icon}
          </Button>
        );
        return action.menu === undefined ? (
          button
        ) : (
          <Menu key={action.id}>
            <MenuTrigger asChild>
              <MenuTooltip label={action.label} side="bottom">
                {button}
              </MenuTooltip>
            </MenuTrigger>
            <MenuPanel align="end">{action.menu}</MenuPanel>
          </Menu>
        );
      })}
    </div>
  );
}
