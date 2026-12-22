import type {
  DesignSize,
  FilesAddress,
} from "@corbits-builder/schemas/artifact";
import { Monitor, Smartphone, Watch } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import styles from "./design-size.module.css";

type SizeStyle = CSSProperties & {
  "--design-width": string;
  "--design-height": string;
};

/** The sizes a design is made for, its default first. Undefined for one filed without form factors. */
export const sizesOf = ({
  formFactors,
}: FilesAddress): readonly DesignSize[] | undefined => formFactors?.[0]?.sizes;

export function SizeIcon({
  size: { width, height },
  className,
}: {
  size: DesignSize;
  className?: string | undefined;
}) {
  const Icon = width > height ? Monitor : width < 300 ? Watch : Smartphone;
  return <Icon size={16} className={className} aria-hidden="true" />;
}

/** The size as the lengths a stylesheet draws its rectangle from. */
export const sizeStyle = ({ width, height }: DesignSize): SizeStyle => ({
  "--design-width": `${String(width)}px`,
  "--design-height": `${String(height)}px`,
});

/**
 * A plain rectangle of exactly the size's width and height, so the page inside lays itself out as
 * it would on that screen. Where there is less room, the whole rectangle is drawn smaller. A design
 * without sizes stands as it is.
 */
export function SizedFrame({
  size,
  children,
}: {
  size: DesignSize | undefined;
  children: ReactNode;
}) {
  if (size === undefined) return children;
  return (
    <div className={styles.room} data-slot="sized-frame">
      <div className={styles.rectangle} style={sizeStyle(size)}>
        {children}
      </div>
    </div>
  );
}
