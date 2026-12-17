import { BookOpen, MonitorPlay, type LucideIcon } from "lucide-react";
import type { SurfaceStatusIcon } from "@corbits-builder/schemas/project";
import { SidebarSurface } from "../../../components/sidebar-shell/sidebar-shell.tsx";
import { StatusIcon } from "../screens/status-icon.tsx";
import type { StatusTone } from "../screens/surface-status.ts";
import { SidebarHeading } from "./sidebar-heading.tsx";
import rowStyles from "./sidebar-row.module.css";
import styles from "./sidebar-sections.module.css";

/** The sidebar's own icons a section may lead with, by name, so the model that lists them draws nothing. */
const ICONS = {
  "monitor-play": MonitorPlay,
  "book-open": BookOpen,
} satisfies Record<string, LucideIcon>;

export type SidebarStatusTone = StatusTone;

export type SidebarSection = {
  id: string;
  label: string;
  /**
   * What leads the row, by name: one of the sidebar's own, or a plugin surface's status icon, drawn
   * as the room draws it wherever the status shows. Absent, the name does.
   */
  icon?:
    | { sidebar: keyof typeof ICONS }
    | { status: SurfaceStatusIcon | undefined }
    | undefined;
  /** Status dot tone for live surfaces. */
  status?: SidebarStatusTone | undefined;
  /** What a screen reader hears for the row, when its label alone does not say what it opens. */
  ariaLabel?: string | undefined;
  /** Live surfaces group under the Live card; others render as standalone rows. */
  group?: "live" | "more" | undefined;
  /** The section is on the page; its row is marked. */
  selected: boolean;
};

export type SidebarSectionsProps = {
  sections: readonly SidebarSection[];
  onOpen: (id: string) => void;
};

/** One of the sidebar's own icons, or a plugin surface's status icon as the room draws it. */
function SectionIcon({ icon }: { icon: NonNullable<SidebarSection["icon"]> }) {
  if ("status" in icon)
    return <StatusIcon icon={icon.status} className={styles.icon} />;
  const Icon = ICONS[icon.sidebar];
  return <Icon className={styles.icon} aria-hidden="true" />;
}

function SectionRow({
  section,
  onOpen,
}: {
  section: SidebarSection;
  onOpen: (id: string) => void;
}) {
  return (
    <button
      type="button"
      className={`${rowStyles.row} ${styles.row}`}
      data-opens=""
      aria-current={section.selected ? "page" : undefined}
      aria-label={section.ariaLabel}
      onClick={() => onOpen(section.id)}
    >
      {section.icon === undefined ? null : <SectionIcon icon={section.icon} />}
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

export function SidebarSections({ sections, onOpen }: SidebarSectionsProps) {
  const live = sections.filter((section) => section.group === "live");
  const rest = sections.filter((section) => section.group !== "live");
  return (
    <>
      {live.length > 0 ? (
        <SidebarSurface>
          <div className={styles.liveHeader} data-slot="sidebar-live-header">
            <SidebarHeading>Live</SidebarHeading>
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
