/**
 * The Projects page as it looks: the projects as cards, tiles or a list,
 * under the stage filters.
 */
import { wording } from "../config.ts";
import {
  Badge,
  Button,
  EmptyState,
  FilterChip,
  LibraryPageHeader,
  type BadgeTone,
} from "@corbits/react-ui";
import { clsx } from "clsx";
import {
  Archive,
  Ellipsis,
  FolderPlus,
  Hammer,
  LayoutGrid,
  Lightbulb,
  List,
  Plus,
  Rocket,
} from "lucide-react";
import {
  useEffect,
  useRef,
  type CSSProperties,
  type ReactElement,
  type ReactNode,
} from "react";
import type { ProjectStage } from "@corbits-builder/schemas/project";
import type { ViewMode } from "../library-view-setting.ts";
import { ProjectCoverView } from "./project-cover.view.tsx";
import styles from "./project-library.module.css";

export type LibraryFilter = ProjectStage | "archived";

/** A project as its card shows it. */
export type LibraryProject = {
  id: string;
  title: string;
  /** What its badge says: its stage, or archived whatever stage it reached. */
  stage: LibraryFilter;
  /** When it was last worked on, as an ISO time and as the card words it ("2 hours ago"). */
  lastActivityAt: string;
  lastActive: string;
  /** The first page of its design, which a tile shows as its cover; null leaves the cover its pattern. */
  mockup: string | null;
};

export type ProjectLibraryViewProps = {
  /** Whether the projects have been read, are still being read, or could not be. */
  status: "loading" | "failed" | "ready";
  /** The filter pressed; null is All, every project that is not archived. */
  filter: LibraryFilter | null;
  onFilterChange: (filter: LibraryFilter | null) => void;
  /** How many projects each filter holds, shown once they have been read. */
  counts: Readonly<Record<LibraryFilter, number>>;
  /** The projects the filter leaves, in the order to show them. */
  projects: readonly LibraryProject[];
  layout: ViewMode;
  onLayoutChange: (layout: ViewMode) => void;
  onOpen: (projectId: string) => void;
  onNewProject: () => void;
  /** A card's cover has come within a screen of the viewport, which is when its mockup is worth reading. */
  onCoverNear: (projectId: string) => void;
  /** A card's options menu, opened by the trigger the page draws for it. */
  menu: (projectId: string, trigger: ReactElement) => ReactNode;
  /**
   * Set when a menu action has taken its card out of the filter: focus moves to the card now at
   * that place, or to the pressed filter when none is left, rather than dropping to the page.
   */
  focusAfterChange: { index: number } | null;
};

const FILTERS: readonly LibraryFilter[] = [
  "idea",
  "building",
  "shipped",
  "archived",
];
const STAGE_TONE: Record<LibraryFilter, BadgeTone> = {
  idea: "neutral",
  building: "info",
  shipped: "success",
  archived: "neutral",
};
const STAGE_ICON: Record<LibraryFilter, ReactNode> = {
  idea: <Lightbulb />,
  building: <Hammer />,
  shipped: <Rocket />,
  archived: <Archive />,
};

/** A stage an empty stage can point to: no project reaches another stage from Shipped. */
type ShownNext = Exclude<LibraryFilter, "shipped">;

/**
 * Where an empty stage points next: a new project, or the stage a project comes to it from (null
 * is All). Shipped points at the projects in Building, the ones that get shipped.
 */
function nextFromEmpty(
  filter: LibraryFilter,
  counts: Readonly<Record<LibraryFilter, number>>,
): ShownNext | null | "new" {
  switch (filter) {
    case "idea":
      return "new";
    case "building":
      return counts.idea > 0 ? "idea" : "new";
    case "shipped":
      return counts.building > 0 ? "building" : null;
    case "archived":
      return null;
  }
}

const COVER_TOKENS = [
  "--chart-1",
  "--chart-2",
  "--chart-3",
  "--chart-4",
  "--chart-5",
  "--primary",
  "--secondary",
  "--success",
] as const;
const COVER_PATTERNS = [
  "linear",
  "radial",
  "stripes",
  "rings",
  "mesh",
] as const;

/** FNV-1a: the same id always draws the same cover. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/** A cover drawn from the theme's tokens, so it follows light and dark. */
function coverOf(projectId: string) {
  const seed = hash(projectId);
  const first = seed % COVER_TOKENS.length;
  const second =
    (first + 1 + ((seed >>> 3) % (COVER_TOKENS.length - 1))) %
    COVER_TOKENS.length;
  return {
    pattern: COVER_PATTERNS[(seed >>> 6) % COVER_PATTERNS.length]!,
    style: {
      "--cover-a": `var(${COVER_TOKENS[first]!})`,
      "--cover-b": `var(${COVER_TOKENS[second]!})`,
      "--cover-angle": `${String((seed >>> 9) % 360)}deg`,
      "--cover-x": `${String(15 + ((seed >>> 17) % 70))}%`,
      "--cover-y": `${String(15 + ((seed >>> 24) % 70))}%`,
    } as CSSProperties,
  };
}

/**
 * Tiles or a list, as two pressed-state buttons in a group: each names itself for assistive tech,
 * and the page owns the choice, which outlives the page.
 */
function ViewToggle({
  mode,
  onChange,
}: {
  mode: ViewMode;
  onChange: (mode: ViewMode) => void;
}) {
  const text = wording.library.view;
  return (
    <div className={styles.track} role="group" aria-label={text.label}>
      <Button
        variant="ghost"
        size="icon"
        className={styles.viewButton}
        aria-pressed={mode === "grid"}
        aria-label={text.grid}
        onClick={() => onChange("grid")}
      >
        <LayoutGrid aria-hidden="true" />
      </Button>
      <Button
        variant="ghost"
        size="icon"
        className={styles.viewButton}
        aria-pressed={mode === "rows"}
        aria-label={text.rows}
        onClick={() => onChange("rows")}
      >
        <List aria-hidden="true" />
      </Button>
    </div>
  );
}

export type ProjectCardsProps = {
  projects: readonly LibraryProject[];
  layout: ViewMode;
  onOpen: (projectId: string) => void;
  /** A card's cover has come within a screen of the viewport, which is when its mockup is worth reading. */
  onCoverNear: (projectId: string) => void;
  /** A card's options menu, opened by the trigger given; without it a card has no menu. */
  menu?: ((projectId: string, trigger: ReactElement) => ReactNode) | undefined;
  /** Whether each card shows its stage; the Projects page filters by it, elsewhere it is noise. */
  stages?: boolean | undefined;
  className?: string | undefined;
};

/** The projects as cards, tiles or a list: each opens its project, and offers its menu when there is one. */
export function ProjectCards({
  projects,
  layout,
  onOpen,
  onCoverNear,
  menu,
  stages = true,
  className,
}: ProjectCardsProps) {
  return (
    <ul
      className={
        className === undefined ? styles.grid : `${styles.grid} ${className}`
      }
      data-view={layout}
      // Without a menu, a card's last line has the corner the menu would take.
      data-menu={menu === undefined ? undefined : ""}
    >
      {projects.map((project) => {
        const cover = coverOf(project.id);
        return (
          <li key={project.id} className={styles.card}>
            <button
              type="button"
              className={styles.cardOpen}
              data-card-open=""
              onClick={() => onOpen(project.id)}
            >
              <ProjectCoverView
                pattern={cover.pattern}
                style={cover.style}
                mockup={project.mockup}
                onNear={() => onCoverNear(project.id)}
              />
              <span className={styles.cardBody}>
                <span className={styles.cardTitle}>{project.title}</span>
                <span className={styles.cardMeta}>
                  {stages ? (
                    <Badge tone={STAGE_TONE[project.stage]}>
                      {wording.library.filter[project.stage]}
                    </Badge>
                  ) : null}
                  <time dateTime={project.lastActivityAt}>
                    {wording.library.lastActivity(project.lastActive)}
                  </time>
                </span>
              </span>
            </button>
            {menu?.(
              project.id,
              <Button
                variant="ghost"
                size="icon"
                className={styles.cardMenu}
                aria-label={wording.shell.projectOptions(project.title)}
              >
                <Ellipsis aria-hidden="true" />
              </Button>,
            )}
          </li>
        );
      })}
    </ul>
  );
}

export function ProjectLibraryView({
  status,
  filter,
  onFilterChange,
  counts,
  projects,
  layout,
  onLayoutChange,
  onOpen,
  onNewProject,
  onCoverNear,
  menu,
  focusAfterChange,
}: ProjectLibraryViewProps) {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (focusAfterChange === null) return;
    const root = section.current;
    if (root === null) return;
    const cards = root.querySelectorAll<HTMLElement>("[data-card-open]");
    const next =
      cards[Math.min(focusAfterChange.index, cards.length - 1)] ??
      root.querySelector<HTMLElement>("[data-filters] [aria-pressed='true']");
    next?.focus();
  }, [focusAfterChange]);

  const newProject = (
    <Button
      variant="primary"
      className={styles.newProject}
      onClick={onNewProject}
    >
      <Plus aria-hidden="true" />
      {wording.shell.newProject}
    </Button>
  );
  const show = (next: ShownNext | null) => (
    <Button
      variant="outline"
      className={styles.show}
      onClick={() => {
        // The button goes with the empty stage, so focus moves to the filter it presses.
        section.current
          ?.querySelectorAll<HTMLElement>("[data-filters] button")
          [next === null ? 0 : FILTERS.indexOf(next) + 1]?.focus();
        onFilterChange(next);
      }}
    >
      {next === null ? wording.library.show.all : wording.library.show[next]}
    </Button>
  );
  const empty = (
    icon: ReactNode,
    title: string,
    lead: string,
    actions: ReactNode,
  ) => (
    <div className={styles.emptyPanel}>
      <EmptyState
        icon={icon}
        title={title}
        description={lead}
        action={<div className={styles.emptyActions}>{actions}</div>}
      />
    </div>
  );

  // With nothing under All, either there are no projects or every one is archived.
  const allArchived = counts.archived > 0;
  let body: ReactNode;
  if (status !== "ready")
    body = (
      <p role="status" className={styles.note}>
        {status === "failed" ? wording.library.failed : wording.library.loading}
      </p>
    );
  else if (projects.length > 0)
    body = (
      <ProjectCards
        projects={projects}
        layout={layout}
        onOpen={onOpen}
        onCoverNear={onCoverNear}
        menu={menu}
      />
    );
  else if (filter === null)
    body = allArchived
      ? empty(
          STAGE_ICON.archived,
          wording.library.allArchivedTitle,
          wording.library.allArchivedLead,
          <>
            {show("archived")}
            {newProject}
          </>,
        )
      : empty(
          <FolderPlus />,
          wording.library.emptyTitle,
          wording.library.emptyLead,
          newProject,
        );
  else {
    const next = nextFromEmpty(filter, counts);
    body = empty(
      STAGE_ICON[filter],
      wording.library.emptyFilter[filter].title,
      wording.library.emptyFilter[filter].lead,
      next === "new" ? newProject : show(next),
    );
  }
  return (
    <section className={styles.page} ref={section}>
      <LibraryPageHeader
        className={styles.header}
        title={wording.library.title}
        subtitle={wording.library.subtitle}
      />
      <div className={styles.toolbar}>
        <div
          className={styles.track}
          data-filters=""
          role="group"
          aria-label={wording.library.filterLabel}
        >
          <FilterChip
            className={styles.filter}
            selected={filter === null}
            onClick={() => onFilterChange(null)}
          >
            {wording.library.all}
          </FilterChip>
          {FILTERS.map((item) => (
            <FilterChip
              key={item}
              className={clsx(
                styles.filter,
                status === "ready" && counts[item] === 0 && styles.empty,
              )}
              selected={filter === item}
              onClick={() => onFilterChange(item)}
            >
              {wording.library.filter[item]}
              {/* The chip's own count turns brand orange when pressed. */}
              {status === "ready" ? (
                <span className={styles.count}>{counts[item]}</span>
              ) : null}
            </FilterChip>
          ))}
        </div>
        <div className={styles.actions}>
          <ViewToggle mode={layout} onChange={onLayoutChange} />
          {newProject}
        </div>
      </div>
      {body}
    </section>
  );
}
