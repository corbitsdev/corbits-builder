import styles from "./ridgeline.module.css";
import darkMotion from "./ridgeline-dark.svg";
import darkStill from "./ridgeline-dark.png";
import lightMotion from "./ridgeline-light.svg";
import lightStill from "./ridgeline-light.png";

// The motion is SMIL inside the SVG, which the page's CSS cannot pause, so reduced motion swaps in
// the still of the revealed terrain instead.
const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";

const THEMES = [
  { theme: styles.onLight, motion: lightMotion, still: lightStill },
  { theme: styles.onDark, motion: darkMotion, still: darkStill },
];

/** A contour map drawing itself, for a wait with nothing else to show. */
export function Ridgeline({ size }: { size: number }) {
  return (
    <span className={styles.ridgeline} aria-hidden="true">
      {THEMES.map(({ theme, motion, still }) => (
        <picture key={motion} className={theme}>
          <source media={REDUCED_MOTION} srcSet={still} />
          <img src={motion} alt="" width={size} height={size} />
        </picture>
      ))}
    </span>
  );
}
