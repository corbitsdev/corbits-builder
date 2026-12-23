import { wording } from "../../config.ts";
import { Badge, Button, type BadgeTone } from "@corbits/react-ui";
import { Ellipsis } from "lucide-react";
import type { ReactElement, ReactNode } from "react";
import type {
  ProjectStage,
  StartedRemovalStatus,
} from "@corbits-builder/schemas/project";
import type { ViewMode } from "../../lib/library-view-setting.ts";
import type { ProjectCover } from "./project-cover.types.ts";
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
  /** Where its started removal stands, which its badge says in place of its stage. */
  removal?: StartedRemovalStatus | undefined;
  cover: ProjectCover;
};

const STAGE_TONE: Record<LibraryFilter, BadgeTone> = {
  idea: "neutral",
  building: "info",
  shipped: "success",
  archived: "neutral",
};

const REMOVAL_TONE: Record<StartedRemovalStatus, BadgeTone> = {
  removing: "info",
  blocked: "warning",
  ready: "neutral",
};

const COVER_TINTS = [
  "--chart-1",
  "--chart-2",
  "--chart-3",
  "--chart-4",
  "--chart-5",
] as const;

/** FNV-1a: the same id always takes the same tint. */
function hash(text: string): number {
  let value = 0x811c9dc5;
  for (let index = 0; index < text.length; index++) {
    value ^= text.charCodeAt(index);
    value = Math.imul(value, 0x01000193);
  }
  return value >>> 0;
}

/** One of the theme's colours, so it follows light and dark. */
const tintOf = (projectId: string) =>
  `var(${COVER_TINTS[hash(projectId) % COVER_TINTS.length]!})`;

export type ProjectCardsProps = {
  projects: readonly LibraryProject[];
  layout: ViewMode;
  onOpen: (projectId: string) => void;
  /** A card's cover has come within a screen of the viewport, which is when it is worth reading. */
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
      data-menu={menu === undefined ? undefined : ""}
    >
      {projects.map((project) => (
        <li key={project.id} className={styles.card}>
          <button
            type="button"
            className={styles.cardOpen}
            data-card-open=""
            onClick={() => onOpen(project.id)}
          >
            <ProjectCoverView
              cover={project.cover}
              title={project.title}
              tint={tintOf(project.id)}
              onNear={() => onCoverNear(project.id)}
            />
            <span className={styles.cardBody}>
              <span className={styles.cardTitle} data-overflow="fade">
                {project.title}
              </span>
              <span className={styles.cardMeta}>
                {project.removal !== undefined ? (
                  <Badge tone={REMOVAL_TONE[project.removal]}>
                    {wording.removal.badge[project.removal]}
                  </Badge>
                ) : stages ? (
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
      ))}
    </ul>
  );
}
