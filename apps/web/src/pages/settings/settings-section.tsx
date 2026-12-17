import { Badge } from "@corbits/react-ui";
import type { ReactNode } from "react";
import styles from "./settings-section.module.css";

/**
 * One settings tab: its title, a lead under it and the tab's actions at its end, then its groups.
 * The menu beside it holds the page's h1, so the title is the h2 its groups sit under.
 */
export function SettingsPage({
  title,
  lead,
  actions,
  children,
}: {
  title: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.page} data-slot="settings-tab">
      <header className={styles.pageHead}>
        <h2>{title}</h2>
        {actions === undefined ? null : (
          <div className={styles.pageActions}>{actions}</div>
        )}
        {lead === undefined ? null : <p>{lead}</p>}
      </header>
      {children}
    </div>
  );
}

/**
 * A titled group of settings: its title, a tag such as Experimental, and a lead on one line, with
 * any actions at its end, then its rows. A rule above each group but the first starts it.
 */
export function SettingsGroup({
  title,
  tag,
  lead,
  actions,
  children,
}: {
  title: ReactNode;
  tag?: ReactNode;
  lead?: ReactNode;
  actions?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className={styles.group} data-slot="settings-group">
      <header className={styles.groupHead}>
        <h3>{title}</h3>
        {tag === undefined ? null : <Badge tone="accent">{tag}</Badge>}
        {lead === undefined ? null : <p>{lead}</p>}
        {actions === undefined ? null : (
          <div className={styles.groupActions}>{actions}</div>
        )}
      </header>
      {children}
    </section>
  );
}

/** A section's rows, with the banners, notes and paragraphs between them. */
export function SettingsSectionBody({ children }: { children: ReactNode }) {
  return (
    <div className={styles.body} data-slot="settings-section-body">
      {children}
    </div>
  );
}

/** A heading for a group of rows inside a section. */
export function SettingsSubhead({ children }: { children: ReactNode }) {
  return (
    <h4 className={styles.subhead} data-slot="settings-subhead">
      {children}
    </h4>
  );
}
