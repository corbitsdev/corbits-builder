import type {
  MarkWays,
  TitleMenu,
} from "../../../components/sidebar-header/sidebar-header.tsx";
import type { FilesListProps } from "./files-list.tsx";
import type { PlanTimelineProps } from "./plan-timeline.tsx";
import type { SidebarSectionsProps } from "./sidebar-sections.tsx";

export type ProjectSidebarViewProps = MarkWays & {
  project: string;
  /** The project's own menu, opened from its name; absent, the name is only shown. */
  menu?: TitleMenu | undefined;
  /** Collapsed, the sidebar holds the name and the plan alone. */
  open: boolean;
  /** The window is too narrow for the sidebar beside the page, so the open sidebar lies over it. */
  drawer: boolean;
  onToggleSidebar: () => void;
  plan: PlanTimelineProps;
  /** The project's files; absent, there is no Files group. */
  files?: FilesListProps | undefined;
  /** The project's sections, each a card of its own under the files; absent, there are none. */
  sections?: SidebarSectionsProps | undefined;
};
