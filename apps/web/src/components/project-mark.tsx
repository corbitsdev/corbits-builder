import {
  CheckCircle2,
  CircleAlert,
  CircleHelp,
  LoaderCircle,
  type LucideIcon,
} from "lucide-react";
import type { ProjectState } from "@corbits-builder/schemas/notifications";
import styles from "./project-mark.module.css";

// The icons are 24 px drawings shown at 14 px, where their own line of 2 lands near 1.2 px on
// screen and reads thin. This one lands near 1.5 px.
const MARK_STROKE = 2.6;

/** A question and a document to approve both wait on an answer, so they share a mark; the words beside it say which. */
const STATE_ICONS: Record<ProjectState, LucideIcon> = {
  question: CircleHelp,
  approval: CircleHelp,
  error: CircleAlert,
  working: LoaderCircle,
  done: CheckCircle2,
};

/**
 * Where a project stands, as an icon: on its tab and in the menu bar's panel alike. Hidden from
 * screen readers, so the words beside it say the same.
 */
export function ProjectMark({ state }: { state: ProjectState }) {
  const Icon = STATE_ICONS[state];
  return (
    <Icon
      className={styles.mark}
      data-mark={state}
      strokeWidth={MARK_STROKE}
      aria-hidden="true"
    />
  );
}
