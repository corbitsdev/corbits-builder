import { dockFade } from "@corbits-builder/plugin-ui/dock-fade";
import { useId, type ReactNode, type Ref } from "react";
import styles from "./plugin-space.module.css";

export function PluginSpace({
  title,
  headingRef,
  children,
}: {
  /** What the screen is, as the plugin names it. */
  title: string;
  headingRef?: Ref<HTMLHeadingElement>;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <aside
      className={styles.space}
      data-slot="plugin-space"
      aria-labelledby={id}
    >
      <h2 ref={headingRef} id={id} className={styles.title} tabIndex={-1}>
        {title}
      </h2>
      <div className={`${styles.body} ${dockFade.scroller}`}>{children}</div>
    </aside>
  );
}
