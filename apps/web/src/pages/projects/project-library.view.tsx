import { wording } from "../../config.ts";
import {
  Button,
  EmptyState,
  FilterChip,
  LibraryPageHeader,
} from "@corbits/react-ui";
import { clsx } from "clsx";
import {
  Archive,
  FolderPlus,
  Hammer,
  LayoutGrid,
  Lightbulb,
  List,
  Plus,
  Rocket,
} from "lucide-react";
import { useEffect, useRef, type ReactNode } from "react";
import type { ViewMode } from "../../lib/library-view-setting.ts";
import {
  ProjectCards,
  type LibraryFilter,
  type LibraryProject,
  type ProjectCardsProps,
} from "./project-cards.tsx";
import type { ProjectLibraryViewProps } from "./project-library.types.ts";
import styles from "./project-library.module.css";

export { ProjectCards };
export type { LibraryFilter, LibraryProject, ProjectCardsProps };

const FILTERS: readonly LibraryFilter[] = [
  "idea",
  "building",
  "shipped",
  "archived",
];

const STAGE_ICON: Record<LibraryFilter, ReactNode> = {
  idea: <Lightbulb />,
  building: <Hammer />,
  shipped: <Rocket />,
  archived: <Archive />,
};

type ShownNext = Exclude<LibraryFilter, "shipped">;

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

function EmptyLibraryPanel({
  icon,
  title,
  lead,
  actions,
}: {
  icon: ReactNode;
  title: string;
  lead: string;
  actions: ReactNode;
}) {
  return (
    <div className={styles.emptyPanel}>
      <EmptyState
        icon={icon}
        title={title}
        description={lead}
        action={<div className={styles.emptyActions}>{actions}</div>}
      />
    </div>
  );
}

type LibraryBodyProps = Pick<
  ProjectLibraryViewProps,
  | "status"
  | "filter"
  | "counts"
  | "projects"
  | "layout"
  | "onOpen"
  | "onCoverNear"
  | "menu"
> & {
  newProject: ReactNode;
  onShowFilter: (next: ShownNext | null) => void;
};

function LibraryBody({
  status,
  filter,
  counts,
  projects,
  layout,
  onOpen,
  onCoverNear,
  menu,
  newProject,
  onShowFilter,
}: LibraryBodyProps) {
  if (status !== "ready")
    return (
      <p role="status" className={styles.note}>
        {status === "failed" ? wording.library.failed : wording.library.loading}
      </p>
    );
  if (projects.length > 0)
    return (
      <ProjectCards
        projects={projects}
        layout={layout}
        onOpen={onOpen}
        onCoverNear={onCoverNear}
        menu={menu}
      />
    );
  const show = (next: ShownNext | null) => (
    <Button
      variant="outline"
      className={styles.show}
      onClick={() => onShowFilter(next)}
    >
      {next === null ? wording.library.show.all : wording.library.show[next]}
    </Button>
  );
  if (filter === null) {
    return counts.archived > 0 ? (
      <EmptyLibraryPanel
        icon={STAGE_ICON.archived}
        title={wording.library.allArchivedTitle}
        lead={wording.library.allArchivedLead}
        actions={
          <>
            {show("archived")}
            {newProject}
          </>
        }
      />
    ) : (
      <EmptyLibraryPanel
        icon={<FolderPlus />}
        title={wording.library.emptyTitle}
        lead={wording.library.emptyLead}
        actions={newProject}
      />
    );
  }
  const next = nextFromEmpty(filter, counts);
  return (
    <EmptyLibraryPanel
      icon={STAGE_ICON[filter]}
      title={wording.library.emptyFilter[filter].title}
      lead={wording.library.emptyFilter[filter].lead}
      actions={next === "new" ? newProject : show(next)}
    />
  );
}

function LibraryToolbar({
  status,
  filter,
  counts,
  layout,
  onFilterChange,
  onLayoutChange,
  newProject,
}: Pick<
  ProjectLibraryViewProps,
  | "status"
  | "filter"
  | "counts"
  | "layout"
  | "onFilterChange"
  | "onLayoutChange"
> & { newProject: ReactNode }) {
  return (
    <div className={styles.toolbar}>
      <div
        className={styles.track}
        data-filters=""
        role="group"
        aria-label={wording.library.filterLabel}
      >
        <FilterChip
          className={styles.filter ?? ""}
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
  );
}

export function ProjectLibraryView(props: ProjectLibraryViewProps) {
  const { focusAfterChange, onNewProject, onFilterChange } = props;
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
  const showFilter = (next: ShownNext | null) => {
    section.current
      ?.querySelectorAll<HTMLElement>("[data-filters] button")
      [next === null ? 0 : FILTERS.indexOf(next) + 1]?.focus();
    onFilterChange(next);
  };

  return (
    <section className={styles.page} ref={section}>
      <LibraryPageHeader
        className={styles.header ?? ""}
        title={wording.library.title}
        subtitle={wording.library.subtitle}
      />
      <LibraryToolbar {...props} newProject={newProject} />
      <LibraryBody
        {...props}
        newProject={newProject}
        onShowFilter={showFilter}
      />
    </section>
  );
}
