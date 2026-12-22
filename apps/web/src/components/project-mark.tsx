import {
  CheckCircle2,
  CircleAlert,
  CircleHelp,
  FileCheck,
  LoaderCircle,
  type LucideIcon,
} from "lucide-react";
import type { ProjectState } from "@corbits-builder/schemas/notifications";
import styles from "./project-mark.module.css";

/** A document to approve is a page, so its outline differs from a question. */
const STATE_ICONS: Record<ProjectState, LucideIcon> = {
  question: CircleHelp,
  approval: FileCheck,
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
  return <Icon className={styles.mark} data-mark={state} aria-hidden="true" />;
}
