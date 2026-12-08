/**
 * Lo-fi wireframe kit — Marks (Figma 245:4).
 * Atomic placeholder shapes composed by navigation, blocks, and layout screens.
 */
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

export function LofiBar({ tone = "heading", width }: LofiBarProps) {
  const style: CSSProperties | undefined =
    width === undefined ? undefined : { width };
  return (
    <span
      className={styles.bar}
      data-slot="lofi-bar"
      data-tone={tone}
      style={style}
      aria-hidden="true"
    />
  );
}

export type LofiButtonProps = {
  kind?: "primary" | "secondary" | undefined;
  width?: number | string | undefined;
};

export function LofiButton({ kind = "primary", width }: LofiButtonProps) {
  const style: CSSProperties | undefined =
    width === undefined ? undefined : { width };
  return (
    <span
      className={styles.button}
      data-slot="lofi-button"
      data-kind={kind}
      style={style}
      aria-hidden="true"
    />
  );
}

export type LofiChipProps = {
  kind?: "status" | "action" | "tab" | undefined;
  width?: number | string | undefined;
  height?: number | undefined;
};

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
      aria-hidden="true"
    />
  );
}

export type LofiIconProps = {
  size?: number | undefined;
};

export function LofiIcon({ size }: LofiIconProps) {
  const style: CSSProperties | undefined =
    size === undefined ? undefined : { width: size, height: size };
  return (
    <span
      className={styles.icon}
      data-slot="lofi-icon"
      style={style}
      aria-hidden="true"
    />
  );
}

export type LofiInputProps = {
  width?: number | string | undefined;
  height?: number | undefined;
};

export function LofiInput({ width, height }: LofiInputProps) {
  const style: CSSProperties | undefined =
    width === undefined && height === undefined
      ? undefined
      : {
          ...(width === undefined ? {} : { width }),
          ...(height === undefined ? {} : { height }),
        };
  return (
    <span
      className={styles.input}
      data-slot="lofi-input"
      style={style}
      aria-hidden="true"
    />
  );
}

export type LofiDividerProps = {
  width?: number | string | undefined;
};

export function LofiDivider({ width }: LofiDividerProps) {
  const style: CSSProperties | undefined =
    width === undefined ? undefined : { width };
  return (
    <span
      className={styles.divider}
      data-slot="lofi-divider"
      style={style}
      aria-hidden="true"
    />
  );
}
