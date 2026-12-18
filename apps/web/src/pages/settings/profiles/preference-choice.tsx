import type { ThemeMode } from "@corbits/react-ui";
import {
  RadioGroup,
  type Choice,
  type ChoiceProps,
} from "@corbits-builder/plugin-ui/choice-segments";
import { clsx } from "clsx";
import type { ReactNode } from "react";
import blueprintDark from "../../../assets/app-icons/blueprint-dark.png";
import blueprint from "../../../assets/app-icons/blueprint.png";
import whiteoutDark from "../../../assets/app-icons/whiteout-dark.png";
import whiteout from "../../../assets/app-icons/whiteout.png";
import wireframeDark from "../../../assets/app-icons/wireframe-dark.png";
import wireframe from "../../../assets/app-icons/wireframe.png";
import type { AppIcon } from "../../../lib/desktop-bridge.ts";
import styles from "./preference-choice.module.css";

const PICTURES = {
  slot: "picture-choice",
  group: styles.pictures ?? "",
  option: styles.pictureOption ?? "",
};

/** Choices shown as pictures of their result, each captioned with its name. */
export function PictureChoice(
  props: ChoiceProps<Choice & { readonly picture: ReactNode }>,
) {
  return (
    <RadioGroup {...props} look={PICTURES}>
      {(option) => (
        <>
          <span className={styles.picture}>{option.picture}</span>
          <span className={styles.caption}>
            <span className={styles.radio} />
            {option.label}
          </span>
        </>
      )}
    </RadioGroup>
  );
}

/** A small page drawn in a theme; System is a light page with a dark right half. */
export function ThemePicture({ mode }: { mode: ThemeMode }) {
  return (
    <>
      <ThemePage dark={mode === "dark"} />
      {mode === "system" ? <ThemePage dark half /> : null}
    </>
  );
}

function ThemePage({ dark, half = false }: { dark: boolean; half?: boolean }) {
  return (
    <span
      className={clsx(styles.page, dark && "dark")}
      data-half={half ? "" : undefined}
    >
      {/* A title bar, then three lines of text. */}
      <span />
      <span />
      <span />
      <span />
    </span>
  );
}

const APP_ICON_DRAWINGS: Record<AppIcon, { light: string; dark: string }> = {
  blueprint: { light: blueprint, dark: blueprintDark },
  whiteout: { light: whiteout, dark: whiteoutDark },
  wireframe: { light: wireframe, dark: wireframeDark },
};

/**
 * An app icon as the Dock draws it, which follows the system's appearance rather than the app's
 * theme.
 */
export function AppIconPicture({ icon }: { icon: AppIcon }) {
  const drawing = APP_ICON_DRAWINGS[icon];
  return (
    <picture className={styles.appIcon}>
      <source srcSet={drawing.dark} media="(prefers-color-scheme: dark)" />
      <img src={drawing.light} alt="" />
    </picture>
  );
}
