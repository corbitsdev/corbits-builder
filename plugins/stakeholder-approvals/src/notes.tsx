import type { ReactNode } from "react";
import styles from "./notes.module.css";

/** A short status or explanation in supporting text. */
export function Note({
  as: Tag = "p",
  role,
  children,
}: {
  /** A span sits within a line of other text rather than a paragraph of its own. */
  as?: "p" | "span";
  role?: "status";
  children: ReactNode;
}) {
  return (
    <Tag className={styles.note} data-slot="inline-note" role={role}>
      {children}
    </Tag>
  );
}

/** What went wrong, where it went wrong; nothing while nothing did. */
export function Fault({ children }: { children: string | null }) {
  if (children === null) return null;
  return (
    <p className={styles.fault} data-slot="fault" role="alert">
      {children}
    </p>
  );
}
