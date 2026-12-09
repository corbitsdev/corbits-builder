import type { CSSProperties } from "react";
import styles from "./marks.module.css";

export type LofiBarTone =
  | "heading"
  | "strong"
  | "line"
  | "subline"
  | "nav"
  | "label";

export type LofiBarProps = {
  tone?: LofiBarTone | undefined;
  width?: number | string | undefined;
};

export type LofiChipProps = {
  kind?: "status" | "action" | undefined;
  width?: number | string | undefined;
  height?: number | undefined;
};

export function LofiBar({ tone = "heading", width }: LofiBarProps) {
  const style: CSSProperties | undefined =
    width === undefined ? undefined : { width };
  return (
    <span
      className={styles.bar}
      data-slot="lofi-bar"
      data-tone={tone}
      style={style}
    />
  );
}

export function LofiButton() {
  return <span className={styles.button} data-slot="lofi-button" />;
}

export function LofiChip({ kind = "status", width, height }: LofiChipProps) {
  const style: CSSProperties | undefined =
    width === undefined && height === undefined
      ? undefined
      : {
          ...(width === undefined ? {} : { width }),
          ...(height === undefined ? {} : { height }),
        };
  return (
    <span
      className={styles.chip}
      data-slot="lofi-chip"
      data-kind={kind}
      style={style}
    />
  );
}

export function LofiIcon() {
  return <span className={styles.icon} data-slot="lofi-icon" />;
}
