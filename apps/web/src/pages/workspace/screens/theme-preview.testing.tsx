import type { CSSProperties } from "react";
import type { PreviewStyle } from "@plugins/designer/src/design-application/typography.tsx";
import styles from "./theme-preview.testing.module.css";

type ThemeVariables = CSSProperties & Record<`--${string}`, string>;

export type ThemePreviewProps = {
  theme: PreviewStyle;
  /** Compact thumbnail for the 6-up Quick Pick grid, or larger stage for Color Theme & Typography. */
  size?: "card" | "stage" | undefined;
  /** Decorative thumbnails inside labeled buttons should be hidden from assistive tech. */
  decorative?: boolean | undefined;
};

const SAMPLE_NAV = ["Orders", "Products", "Customers", "Reports"] as const;

const SAMPLE_ORDERS = [
  {
    title: "Sourdough loaf × 4",
    meta: "Pickup 08:30 · Maria",
    status: "Baking",
    tone: "warning",
  },
  {
    title: "Cinnamon buns × 12",
    meta: "Pickup 09:00 · Café Lumo",
    status: "Ready",
    tone: "success",
  },
  {
    title: "Rye loaf × 2",
    meta: "Pickup 09:15 · Tom",
    status: "Baking",
    tone: "warning",
  },
  {
    title: "Almond croissants × 6",
    meta: "Pickup 09:45 · Aisha",
    status: "Queued",
    tone: "neutral",
  },
] as const;

const ORDERS_SHOWN = {
  card: SAMPLE_ORDERS,
  stage: SAMPLE_ORDERS.slice(0, 2),
} as const;

function toCssVars(theme: PreviewStyle): ThemeVariables {
  return {
    "--background": theme.background,
    "--nav": theme.nav,
    "--card": theme.card,
    "--primary": theme.primary,
    "--primary-foreground": theme.primaryForeground,
    "--foreground": theme.foreground,
    "--muted-foreground": theme.mutedForeground,
    "--border": theme.border,
    "--success": theme.success,
    "--success-foreground": theme.successForeground,
    "--warning": theme.warning,
    "--warning-foreground": theme.warningForeground,
    "--font-heading": theme.fontHeading,
    "--font-body": theme.fontBody,
    "--font-weight-heading": String(theme.fontWeightHeading),
    "--font-weight-body": "400",
    "--font-weight-emphasis": "500",
    "--line-height-heading": String(theme.lineHeightHeading ?? 1.2),
    "--line-height-body": String(theme.lineHeightBody ?? 1.5),
    "--radius-sm": theme.radiusSm,
    "--radius-md": theme.radiusMd,
    "--shadow-card": theme.shadowCard,
  };
}

/**
 * A sample bakery app ("Crumb & Co / Today's orders") drawn in a theme, for the design steps'
 * stories to fill their preview slots with. The real steps preview the person's own app, so this
 * is only a story fixture.
 */
export function ThemePreview({
  theme,
  size = "card",
  decorative = true,
}: ThemePreviewProps) {
  return (
    <div
      className={styles.preview}
      data-slot="theme-preview"
      data-size={size}
      style={toCssVars(theme)}
      aria-hidden={decorative || undefined}
    >
      <div className={styles.frame}>
        <div className={styles.nav}>
          <div className={styles.brand}>
            <span className={styles.brandMark} />
            <span className={styles.brandName}>Crumb &amp; Co</span>
          </div>
          <ul className={styles.navList}>
            {SAMPLE_NAV.map((item, index) => (
              <li
                key={item}
                className={styles.navItem}
                data-active={index === 0 ? "" : undefined}
              >
                {item}
              </li>
            ))}
          </ul>
        </div>
        <div className={styles.main}>
          <div className={styles.header}>
            <div className={styles.headingGroup}>
              <p className={styles.heading}>Today&apos;s orders</p>
              <p className={styles.subheading}>
                12 orders to bake before 10:00
              </p>
            </div>
            <span className={styles.cta}>New order</span>
          </div>
          {size === "stage" && (
            <p className={styles.intro}>
              Orders are sorted by pickup time. Open one to see what&apos;s in
              it and mark it ready.
            </p>
          )}
          <ul className={styles.orders}>
            {ORDERS_SHOWN[size].map((order) => (
              <li key={order.title} className={styles.orderRow}>
                <div className={styles.orderText}>
                  <span className={styles.orderTitle}>{order.title}</span>
                  <span className={styles.orderMeta}>{order.meta}</span>
                </div>
                <span className={styles.badge} data-tone={order.tone}>
                  {order.status}
                </span>
              </li>
            ))}
          </ul>
        </div>
      </div>
    </div>
  );
}
