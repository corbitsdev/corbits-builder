import type { ThemeMode } from "@corbits/react-ui";
import {
  RadioGroup,
  type Choice,
  type ChoiceProps,
} from "@corbits-builder/plugin-ui/choice-segments";
import { clsx } from "clsx";
import type { ReactNode } from "react";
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
