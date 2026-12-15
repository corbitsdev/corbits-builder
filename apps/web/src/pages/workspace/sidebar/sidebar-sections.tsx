import {
  BookOpen,
  Globe,
  MonitorPlay,
  PanelRight,
  type LucideIcon,
} from "lucide-react";
import { SidebarSurface } from "../../../components/sidebar-shell/sidebar-shell.tsx";
import { SidebarHeading } from "./sidebar-heading.tsx";
import rowStyles from "./sidebar-row.module.css";
import styles from "./sidebar-sections.module.css";

/** The icons a section may lead with, by name, so the model that lists them draws nothing. */
const ICONS = {
  "monitor-play": MonitorPlay,
  "book-open": BookOpen,
  globe: Globe,
} satisfies Record<string, LucideIcon>;

export type SidebarStatusTone =
  | "success"
  | "warning"
  | "destructive"
  | "needs_you"
  | "neutral";

export type SidebarSection = {
  id: string;
  label: string;
  /** What leads the row; absent, the name does. */
  icon?: keyof typeof ICONS | undefined;
  /** Status dot tone for live surfaces. */
  status?: SidebarStatusTone | undefined;
  /** Live surfaces group under the Live card; others render as standalone rows. */
  group?: "live" | "more" | undefined;
  /** Whether the surface can dock in the wide-desktop right rail. */
  dockable?: boolean | undefined;
  /** The section is on the page; its row is marked. */
  selected: boolean;
};

export type SidebarSectionsProps = {
  sections: readonly SidebarSection[];
  onOpen: (id: string) => void;
  /** Wide-desktop right rail open state, when a rail-dockable surface exists. */
  railOpen?: boolean | undefined;
  /** Toggles the wide-desktop right rail, persisted per project. */
  onToggleRail?: (() => void) | undefined;
};

function SectionRow({
  section,
  onOpen,
}: {
  section: SidebarSection;
  onOpen: (id: string) => void;
}) {
  const Icon = section.icon === undefined ? null : ICONS[section.icon];
  return (
    <button
      type="button"
      className={`${rowStyles.row} ${styles.row}`}
      data-opens=""
      aria-current={section.selected ? "page" : undefined}
      onClick={() => onOpen(section.id)}
    >
      {Icon === null ? null : (
        <Icon className={styles.icon} aria-hidden="true" />
      )}
      <span className={rowStyles.name}>{section.label}</span>
      {section.status === undefined ? null : (
        <span
          className={styles.dot}
          data-tone={section.status}
          data-slot="sidebar-status-dot"
          aria-hidden="true"
        />
      )}
    </button>
  );
}

export function SidebarSections({
  sections,
  onOpen,
  railOpen,
  onToggleRail,
}: SidebarSectionsProps) {
  const live = sections.filter((section) => section.group === "live");
  const rest = sections.filter((section) => section.group !== "live");
  const showRailToggle =
    onToggleRail !== undefined && live.some((section) => section.dockable);
  return (
    <>
      {live.length > 0 ? (
        <SidebarSurface>
          <div className={styles.liveHeader} data-slot="sidebar-live-header">
            <SidebarHeading>Live</SidebarHeading>
            {showRailToggle ? (
              <button
                type="button"
                className={styles.railToggle}
                aria-pressed={railOpen === true}
                aria-label={
                  railOpen === true ? "Hide side rail" : "Dock side rail"
                }
                title={railOpen === true ? "Hide side rail" : "Dock side rail"}
                data-slot="sidebar-rail-toggle"
                onClick={onToggleRail}
              >
                <PanelRight className={styles.railIcon} aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <div className={styles.liveList} data-slot="sidebar-live-list">
            {live.map((section) => (
              <SectionRow key={section.id} section={section} onOpen={onOpen} />
            ))}
          </div>
        </SidebarSurface>
      ) : null}
      {rest.map((section) => (
        <SidebarSurface key={section.id}>
          <SectionRow section={section} onOpen={onOpen} />
        </SidebarSurface>
      ))}
    </>
  );
}
