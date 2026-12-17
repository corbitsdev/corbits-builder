import { PageTop } from "@corbits-builder/plugin-ui/page";
import styles from "./step-heading.module.css";

/**
 * A designer page's heading: a quiet eyebrow in the page's top row, level with the room's close
 * button, then its title and a line on what to do, centred. A page whose top row names something
 * else, such as an opened screen, goes without the eyebrow.
 */
export function StepHeading({
  eyebrow,
  title,
  intro,
}: {
  eyebrow?: string | undefined;
  title: string;
  intro?: string | undefined;
}) {
  return (
    <header className={styles.heading} data-slot="step-heading">
      {eyebrow === undefined ? null : (
        <PageTop middle={<p className={styles.eyebrow}>{eyebrow}</p>} />
      )}
      <h2 className={styles.title}>{title}</h2>
      {intro === undefined ? null : <p className={styles.intro}>{intro}</p>}
    </header>
  );
}
