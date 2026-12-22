import type {
  DesignSize,
  FilesAddress,
} from "@corbits-builder/schemas/artifact";
import { Button } from "@corbits/react-ui";
import { Monitor, Smartphone, Watch } from "lucide-react";
import type { CSSProperties, ReactNode } from "react";
import styles from "./design-size.module.css";

type SizeStyle = CSSProperties & {
  "--design-width": string;
  "--design-height": string;
};

const PICTURE =
  /^\.shots\/(?<screen>[^/@]+)(?<state>\/[^@]+)?(?:@(?<size>[^/@]+))?\.png$/;

/** What a screenshot's path says: its screen, the size it was taken at when that is not the default, and its path at the default size. */
export function pictureOf(shot: string) {
  const { screen = shot, state = "", size } = PICTURE.exec(shot)?.groups ?? {};
  return {
    screen,
    size,
    base: size === undefined ? shot : `.shots/${screen}${state}.png`,
  };
}

/** The screenshots at each screen's default size, one per screen and state. */
export const defaultPictures = (shots: readonly string[]) =>
  shots.filter((shot) => pictureOf(shot).size === undefined);

/**
 * The sizes of the form factor a screenshot's screen belongs to, its default first. A screen that
 * names no form factor, or no screen at all, takes the design's first. Undefined for a design
 * filed without form factors.
 */
export function sizesFor(
  { formFactors, screens }: FilesAddress,
  shot?: string | null,
): readonly DesignSize[] | undefined {
  const own = shot ? screens?.[pictureOf(shot).screen] : undefined;
  return (formFactors?.find(({ is }) => is === own) ?? formFactors?.[0])?.sizes;
}

/** The filed screenshot of the same screen and state at another size, if there is one. */
export function pictureAt(
  files: FilesAddress,
  shot: string,
  size: DesignSize,
  sizes: readonly DesignSize[],
): string | undefined {
  const { base } = pictureOf(shot);
  const path =
    size.name === sizes[0]?.name
      ? base
      : base.replace(/\.png$/, `@${size.name}.png`);
  return files.shots?.includes(path) ? path : undefined;
}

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

/** One button per size; a single size leaves nothing to choose, so it draws none. */
export function SizeButtons({
  sizes,
  size,
  onSize,
  label,
  className,
}: {
  sizes: readonly DesignSize[];
  size: DesignSize;
  onSize: (size: DesignSize) => void;
  label: (name: string) => string;
  className?: string | undefined;
}) {
  if (sizes.length < 2) return null;
  return sizes.map((item) => (
    <Button
      key={item.name}
      type="button"
      size="icon"
      className={className}
      variant={item.name === size.name ? "secondary" : "ghost"}
      aria-label={label(item.name)}
      title={label(item.name)}
      aria-pressed={item.name === size.name}
      onClick={() => onSize(item)}
    >
      <SizeIcon size={item} />
    </Button>
  ));
}

/** The size as the lengths a stylesheet draws its rectangle from. */
export const sizeStyle = ({ width, height }: DesignSize): SizeStyle => ({
  "--design-width": `${String(width)}px`,
  "--design-height": `${String(height)}px`,
});

/**
 * A plain rectangle of exactly the size's width and height, so the page inside lays itself out as
 * it would on that screen. Where there is less room, the whole rectangle is drawn smaller.
 */
export function SizedFrame({
  size,
  children,
}: {
  size: DesignSize;
  children: ReactNode;
}) {
  return (
    <div className={styles.room} data-slot="sized-frame">
      <div className={styles.rectangle} style={sizeStyle(size)}>
        {children}
      </div>
    </div>
  );
}
