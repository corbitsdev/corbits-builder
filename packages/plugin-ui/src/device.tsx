import type { ComponentProps, CSSProperties, ReactNode } from "react";
import type {
  DesignFormFactor,
  FilesAddress,
  FormFactorSize,
} from "@corbits-builder/schemas/artifact";
import styles from "./device.module.css";
import { FormFactorPage } from "./page-frame.tsx";

export type DeviceStyle = CSSProperties & {
  "--page-width": string;
  "--page-height": string;
  "--page-ratio": string;
  "--page-tallness": string;
};

/**
 * The device a form factor is shown on, which is the one it names. A web app has two, told apart by
 * the size. One the project wrote takes the device of the one it is based on, and stands in a plain
 * box when it is based on none, such as a menu bar panel.
 */
function deviceOf({ key, basedOn }: DesignFormFactor, size: FormFactorSize) {
  switch (basedOn ?? key.replace(/-(?:ios|android)$/, "")) {
    case "phone-app":
      return "phone";
    case "watch-app":
      return "watch";
    case "web-app":
      if (size.name === "desktop") return "laptop";
      return size.name === "phone" ? "phone" : "box";
    default:
      return "box";
  }
}

/** The camera of a phone app's platform. A web page on a phone leaves no room for one, so it has none. */
function cameraOf({ key }: DesignFormFactor) {
  if (key.endsWith("-ios")) return "island";
  return key.endsWith("-android") ? "hole" : undefined;
}

/** A picture on the screen of its device, whose looks are all in the stylesheet. */
export function Device({
  as: Box = "div",
  children,
}: {
  as?: "div" | "span";
  children: ReactNode;
}) {
  return (
    <Box className={styles.device} data-slot="device">
      <Box className={styles.deviceBody}>
        <Box className={styles.deviceScreen}>{children}</Box>
      </Box>
    </Box>
  );
}

/** A device inside a tile, which is a button and so holds no `div`. */
export const TileDevice = ({ children }: { children: ReactNode }) => (
  <Device as="span">{children}</Device>
);

/** The form factor an opened screen is for, and which of its sizes it is shown at. */
export type ShownDevice = { factor: DesignFormFactor; size: FormFactorSize };

/** What the stylesheet draws a form factor's device from. */
export const deviceProps = (factor: DesignFormFactor, size: FormFactorSize) => {
  const style: DeviceStyle = {
    "--page-width": `${String(size.width)}px`,
    "--page-height": `${String(size.height)}px`,
    "--page-ratio": `${String(size.width)} / ${String(size.height)}`,
    "--page-tallness": String(size.height / size.width),
  };
  return {
    style,
    "data-device": deviceOf(factor, size),
    "data-camera": cameraOf(factor),
  };
};

/**
 * An opened screen on its device, as large as the page has room for. The live page and the picture
 * that takes comments both stand in it, so changing between them moves nothing.
 */
export function DeviceStage({
  factor,
  size,
  children,
}: {
  factor: DesignFormFactor;
  size: FormFactorSize;
  children: ReactNode;
}) {
  return (
    <div
      className={styles.deviceRoom}
      data-slot="device-stage"
      {...deviceProps(factor, size)}
    >
      <div className={styles.deviceSpace} data-slot="device-space">
        <Device>{children}</Device>
      </div>
    </div>
  );
}

/** A form factor's own live page, laid out at its exact size and drawn at the device's. */
export function LivePage(props: ComponentProps<typeof FormFactorPage>) {
  return (
    <div className={styles.livePage}>
      <div className={styles.livePageSize}>
        <FormFactorPage {...props} />
      </div>
    </div>
  );
}

/** Every form factor's live page at its first size, each on its device under its name. */
export function DeviceRow({
  files,
  formFactors,
}: {
  files: FilesAddress;
  formFactors: readonly DesignFormFactor[];
}) {
  return (
    <div className={styles.rowRoom} data-slot="device-row">
      <div className={styles.row}>
        {formFactors.map((factor) => {
          const [size] = factor.sizes;
          return size === undefined ? null : (
            <section
              key={factor.key}
              className={styles.item}
              aria-label={factor.label}
              {...deviceProps(factor, size)}
            >
              <h3 className={styles.name}>{factor.label}</h3>
              <Device>
                <LivePage files={files} factor={factor} size={size} />
              </Device>
            </section>
          );
        })}
      </div>
    </div>
  );
}
