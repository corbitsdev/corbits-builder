import { LofiBar, LofiIcon } from "./marks.tsx";
import styles from "./navigation.module.css";

export type LofiNavItemProps = {
  nav?: "side" | "top" | undefined;
  current?: boolean | undefined;
};

export type LofiSidebarProps = {
  sections?: number | undefined;
  currentIndex?: number | undefined;
};

export type LofiTopBarProps = {
  sections?: number | undefined;
  currentIndex?: number | undefined;
};

export function LofiNavItem({
  nav = "side",
  current = false,
}: LofiNavItemProps) {
  const barWidth = nav === "top" ? (current ? 40 : 34) : current ? 50 : 46;
  return (
    <span
      className={styles.navItem}
      data-slot="lofi-nav-item"
      data-nav={nav}
      data-current={current ? "" : undefined}
    >
      <LofiBar tone={current ? "strong" : "nav"} width={barWidth} />
      {nav === "top" && current ? <span className={styles.underline} /> : null}
    </span>
  );
}

export function LofiSidebar({
  sections = 4,
  currentIndex = 0,
}: LofiSidebarProps) {
  return (
    <div className={styles.sidebar} data-slot="lofi-sidebar">
      <div className={styles.logo}>
        <LofiIcon />
      </div>
      <div className={styles.sections}>
        {Array.from({ length: sections }, (_, index) => (
          <LofiNavItem
            key={index}
            nav="side"
            current={index === currentIndex}
          />
        ))}
      </div>
    </div>
  );
}

export function LofiTopBar({
  sections = 4,
  currentIndex = 0,
}: LofiTopBarProps) {
  return (
    <div className={styles.topBar} data-slot="lofi-top-bar">
      <LofiIcon />
      {Array.from({ length: sections }, (_, index) => (
        <LofiNavItem key={index} nav="top" current={index === currentIndex} />
      ))}
    </div>
  );
}
