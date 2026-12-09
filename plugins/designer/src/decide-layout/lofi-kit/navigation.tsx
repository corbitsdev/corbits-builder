import { LofiBar, LofiIcon } from "./marks.tsx";
import styles from "./navigation.module.css";
import type { LofiNavigation } from "./navigation.types.ts";

export type LofiNavItemProps = {
  nav: LofiNavigation;
  current?: boolean | undefined;
};

const NAV_BAR_WIDTH: Record<
  LofiNavigation,
  { current: number; other: number }
> = {
  sidebar: { current: 50, other: 46 },
  "top-bar": { current: 40, other: 34 },
};

const SECTIONS = 4;

export function LofiNavItem({ nav, current = false }: LofiNavItemProps) {
  const widths = NAV_BAR_WIDTH[nav];
  const barWidth = current ? widths.current : widths.other;
  return (
    <span
      className={styles.navItem}
      data-slot="lofi-nav-item"
      data-nav={nav}
      data-current={current ? "" : undefined}
    >
      <LofiBar tone={current ? "strong" : "nav"} width={barWidth} />
      {nav === "top-bar" && current && <span className={styles.underline} />}
    </span>
  );
}

export function LofiSidebar() {
  return (
    <div className={styles.sidebar} data-slot="lofi-sidebar">
      <div className={styles.logo}>
        <LofiIcon />
      </div>
      <div className={styles.sections}>
        {Array.from({ length: SECTIONS }, (_, index) => (
          <LofiNavItem key={index} nav="sidebar" current={index === 0} />
        ))}
      </div>
    </div>
  );
}

export function LofiTopBar() {
  return (
    <div className={styles.topBar} data-slot="lofi-top-bar">
      <LofiIcon />
      {Array.from({ length: SECTIONS }, (_, index) => (
        <LofiNavItem key={index} nav="top-bar" current={index === 0} />
      ))}
    </div>
  );
}
