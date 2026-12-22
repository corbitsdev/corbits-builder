import { PageBack, PageTop } from "@corbits-builder/plugin-ui/page";
import { text } from "./definition.ts";
import grid from "./grid.module.css";
import styles from "./view.module.css";
import { type FormFactors, screenOf, stateOf } from "./shots.ts";
import type { ShownDevice } from "@corbits-builder/plugin-ui/device";

/**
 * Names what is open in the page's top row. A form factor's screen is named with its state and its
 * form factor. A web page can be clicked through to other screens without telling us, so while live
 * it keeps the general title. Without `onBack` there is no gallery to return to.
 */
export function EnlargedHeader({
  shot,
  formFactors,
  device,
  live,
  onBack,
}: {
  shot: string;
  formFactors?: FormFactors;
  device?: ShownDevice | undefined;
  live: boolean;
  onBack: (() => void) | undefined;
}) {
  const named = shot !== "" && (device !== undefined || !live);
  return (
    <PageTop
      start={
        onBack === undefined ? null : (
          <PageBack label={text.back} onClick={onBack} />
        )
      }
      middle={
        <div className={grid.enlargedTitle}>
          <h2 className={styles.enlargedName}>
            {named && (
              <span className={grid.enlargedScreen}>
                {text.enlarged(screenOf(shot, formFactors), stateOf(shot))}
              </span>
            )}
            {device !== undefined && (
              <span className={grid.enlargedPlace}>{device.factor.label}</span>
            )}
            {device === undefined && !named && text.title}
          </h2>
        </div>
      }
    />
  );
}
