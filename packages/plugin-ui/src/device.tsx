import type { CSSProperties, ReactNode } from "react";
import type {
  DesignFormFactor,
  FilesAddress,
  FormFactorFrame,
  FormFactorSize,
} from "@corbits-builder/schemas/artifact";
import styles from "./device.module.css";
import { sizeText } from "./form-factors.ts";
import { PageFrame } from "./page-frame.tsx";

type DeviceStyle = CSSProperties & {
  "--page-width": string;
  "--page-height": string;
  "--page-ratio": string;
  "--page-tallness": string;
  // A frame's own measures, as shares of its width.
  "--screen"?: string;
  "--rim"?: string;
  "--frame-width"?: string;
  "--frame-height"?: string;
  "--frame-inset"?: string;
  "--frame-radius"?: string;
};

/**
 * The device a form factor is shown on, which is the one it names. A web app has two, told apart by
 * the size. One the project wrote takes the device of the one it is based on. Written whole, such as
 * a menu bar panel, it stands in the frame it brings, or in a plain box.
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

/** The frame a form factor brings, which is drawn for its first size alone. */
const frameOf = ({ frame, sizes }: DesignFormFactor, size: FormFactorSize) =>
  size.name === sizes[0]?.name ? frame : undefined;

// A frame is a page an agent wrote, so it runs no script and loads nothing from anywhere.
const sealed = (html: string) =>
  `<!doctype html><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">${html}`;

/** The camera of a phone app's platform. A web page on a phone leaves no room for one, so it has none. */
function cameraOf({ key }: DesignFormFactor) {
  if (key.endsWith("-ios")) return "island";
  return key.endsWith("-android") ? "hole" : undefined;
}

/** A picture on the screen of its device, whose looks are all in the stylesheet. */
export function Device({
  as: Box = "div",
  frame,
  children,
}: {
  as?: "div" | "span";
  frame?: FormFactorFrame | undefined;
  children: ReactNode;
}) {
  return (
    <Box className={styles.device} data-slot="device">
      <Box className={styles.deviceBody}>
        {frame !== undefined && (
          <Box className={styles.frame} data-slot="device-frame">
            <iframe
              title=""
              aria-hidden="true"
              tabIndex={-1}
              sandbox=""
              loading="lazy"
              srcDoc={sealed(frame.html)}
            />
          </Box>
        )}
        <Box className={styles.deviceScreen}>{children}</Box>
      </Box>
    </Box>
  );
}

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
  const frame = frameOf(factor, size);
  if (frame !== undefined) {
    const share = (pixels: number) =>
      `calc(${String(pixels / frame.width)} * 100cqi)`;
    style["--screen"] = String(size.width / frame.width);
    style["--rim"] = String((frame.height - size.height) / frame.width);
    style["--frame-width"] = `${String(frame.width)}px`;
    style["--frame-height"] = `${String(frame.height)}px`;
    style["--frame-radius"] = share(frame.radius ?? 0);
    style["--frame-inset"] = [
      frame.top,
      frame.width - frame.left - size.width,
      frame.height - frame.top - size.height,
      frame.left,
    ]
      .map(share)
      .join(" ");
  }
  return {
    style,
    "data-device": frame === undefined ? deviceOf(factor, size) : "frame",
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
        <Device frame={frameOf(factor, size)}>{children}</Device>
      </div>
    </div>
  );
}

/** A form factor's own live page, laid out at its exact size and drawn at the device's. */
export function LivePage({
  files,
  factor,
  size,
  route,
}: ShownDevice & { files: FilesAddress; route?: string | undefined }) {
  const url = `${files.url}form-factors/${factor.key}/index.html${route ? `#/${route}` : ""}`;
  return (
    <div className={styles.livePage}>
      <div className={styles.livePageSize}>
        <PageFrame
          files={{ ...files, url }}
          title={`${factor.label}, ${sizeText(size)}`}
        />
      </div>
    </div>
  );
}

/** Every form factor's live page at its first size, each on its device under its name. */
export function DeviceRow({ files }: { files: FilesAddress }) {
  const { formFactors = [] } = files;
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
              <Device frame={factor.frame}>
                <LivePage files={files} factor={factor} size={size} />
              </Device>
            </section>
          );
        })}
      </div>
    </div>
  );
}
