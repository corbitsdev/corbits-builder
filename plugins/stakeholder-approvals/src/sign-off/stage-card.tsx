import { ScreenCard } from "@corbits-builder/plugin-ui/screen-card";
import type { ComponentProps } from "react";
import styles from "../sign-off.module.css";

type StageCardProps = Omit<ComponentProps<typeof ScreenCard>, "className">;

// Every state of the sign-off, reading included, stands in this one frame, so nothing moves as one
// gives way to the next.
export function StageCard(props: StageCardProps) {
  return (
    <div className={styles.stage} data-slot="stakeholder-stage">
      <ScreenCard {...props} className={styles.page} />
    </div>
  );
}
