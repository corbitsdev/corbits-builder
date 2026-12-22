/* A stand-in for the real shells, so the layouts can be judged with and without them. Another
   component with the same props takes its place by changing one import. */
import type { CSSProperties, ReactNode } from "react";
import {
  AppWindow,
  BatteryFull,
  LayoutPanelTop,
  Search,
  SlidersHorizontal,
  Wifi,
} from "lucide-react";
import { fitInside } from "./fit.ts";
import { footprint, type ShellKind } from "./footprint.ts";

export type DeviceShellProps = {
  shell: ShellKind;
  platform: string | undefined;
  width: number;
  height: number;
  on: boolean;
  maxWidth: number;
  maxHeight: number;
  children: ReactNode;
};

type Drawn = { width: number; height: number };

const box = (
  left: number,
  top: number,
  width: number,
  height: number,
  rest: CSSProperties = {},
): CSSProperties => ({
  position: "absolute",
  left,
  top,
  width,
  height,
  ...rest,
});

const CORNERS: Partial<Record<ShellKind, CSSProperties["borderRadius"]>> = {
  phone: 48,
  watch: 40,
  tablet: 18,
  tv: 4,
  car: 14,
  kiosk: 6,
  "menu-bar": 12,
};

const INK = "#17181b";
const LIGHTS = ["#ec6a5e", "#f4bf4f", "#61c554"];

function Phone({ width, height, platform }: Drawn & { platform?: string }) {
  const android = platform === "android";
  return (
    <>
      <div
        style={box(-3, 178, 4, 58, { background: "#3b3d42", borderRadius: 3 })}
      />
      <div
        style={box(-3, 252, 4, 58, { background: "#3b3d42", borderRadius: 3 })}
      />
      <div
        style={box(width - 1, 210, 4, 92, {
          background: "#3b3d42",
          borderRadius: 3,
        })}
      />
      <div
        style={box(0, 0, width, height, {
          borderRadius: 64,
          background: INK,
          boxShadow: "inset 0 0 0 3px #4a4d54, inset 0 0 0 5px #0c0d0f",
        })}
      />
      <div
        style={box(
          width / 2 - (android ? 9 : 54),
          android ? 30 : 28,
          android ? 18 : 108,
          android ? 18 : 31,
          { borderRadius: 20, background: "#000", zIndex: 2 },
        )}
      />
    </>
  );
}

function Watch({ width, height }: Drawn) {
  const strap = (top: number, flip: boolean) => (
    <div
      style={box(46, top, width - 98, 76, {
        background: `linear-gradient(${flip ? "0deg" : "180deg"}, #55585f00, #55585f 60%)`,
        borderRadius: 8,
      })}
    />
  );
  return (
    <>
      {strap(0, false)}
      {strap(height - 76, true)}
      <div
        style={box(width - 10, height / 2 - 50, 10, 42, {
          background: "linear-gradient(#8b8e95, #5a5d64)",
          borderRadius: 4,
        })}
      />
      <div
        style={box(0, 44, width - 6, height - 88, {
          borderRadius: 68,
          background: "linear-gradient(135deg, #a5a8ae, #6e7178)",
        })}
      />
      <div
        style={box(8, 52, width - 22, height - 104, {
          borderRadius: 61,
          background: "#08090a",
        })}
      />
    </>
  );
}

function Bar({
  width,
  height,
  tall,
  address,
}: Drawn & { tall: number; address: boolean }) {
  return (
    <>
      <div
        style={box(0, 0, width, height, {
          borderRadius: 14,
          background: "#e9e8e7",
          boxShadow: "0 0 0 2px #cfcdcb",
        })}
      />
      {LIGHTS.map((color, index) => (
        <div
          key={color}
          style={box(24 + index * 26, tall / 2 - 8, 16, 16, {
            borderRadius: 16,
            background: color,
          })}
        />
      ))}
      {address ? (
        <div
          style={box(width / 2 - 260, 13, 520, tall - 26, {
            borderRadius: 10,
            background: "#fbfafa",
          })}
        />
      ) : null}
    </>
  );
}

const HILLS = `url("data:image/svg+xml,${encodeURIComponent(
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1000 760" preserveAspectRatio="none"><rect width="1000" height="760" fill="#c3ccc7"/><circle cx="215" cy="250" r="88" fill="#ecd8b2"/><path d="M0 400C140 320 260 470 420 420S760 270 1000 340V760H0Z" fill="#a3b0a2"/><path d="M0 520C180 430 330 560 520 490S820 400 1000 470V760H0Z" fill="#7f9688"/><path d="M0 640C220 540 420 680 620 600S880 540 1000 590V760H0Z" fill="#5f7a70"/></svg>`,
)}")`;

function MenuBar({ width, height, icon }: Drawn & { icon: number }) {
  const glyphs = [Wifi, BatteryFull, Search, SlidersHorizontal];
  return (
    <>
      <div
        style={box(0, 0, width, height, {
          borderRadius: 14,
          background: `${HILLS} center / 100% 100%`,
          boxShadow: "0 0 0 1px #0000001f",
        })}
      />
      <div
        style={box(0, 0, width, 30, {
          display: "flex",
          alignItems: "center",
          gap: 16,
          padding: "0 14px",
          borderRadius: "14px 14px 0 0",
          background: "#eef1edd9",
          color: "#1f2422",
          fontSize: 13,
          whiteSpace: "nowrap",
          overflow: "hidden",
        })}
      >
        <AppWindow size={14} aria-hidden="true" />
        <b style={{ fontWeight: 600 }}>Finder</b>
        <span>File</span>
        <span>Edit</span>
        <span>View</span>
      </div>
      <div
        style={box(icon - 15, 3, 30, 24, {
          display: "grid",
          placeItems: "center",
          borderRadius: 6,
          background: "#1f242226",
          color: "#1f2422",
        })}
      >
        <LayoutPanelTop size={15} aria-hidden="true" />
      </div>
      <div
        style={box(icon + 26, 0, width - icon - 36, 30, {
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          color: "#1f2422",
          fontSize: 13,
          whiteSpace: "nowrap",
        })}
      >
        {glyphs.map((Glyph, index) => (
          <Glyph key={index} size={15} aria-hidden="true" />
        ))}
        <span>9:41</span>
      </div>
    </>
  );
}

function Tv({ width, height }: Drawn) {
  const foot = (left: number) => (
    <div
      style={box(left, height - 96, 200, 96, {
        background: "linear-gradient(#24262a, #3a3d43)",
        clipPath:
          "polygon(38% 0, 62% 0, 100% 100%, 88% 100%, 50% 34%, 12% 100%, 0 100%)",
      })}
    />
  );
  return (
    <>
      {foot(width * 0.16)}
      {foot(width * 0.84 - 200)}
      <div
        style={box(0, 0, width, height - 88, {
          borderRadius: 16,
          background: "#0d0e10",
          boxShadow: "inset 0 0 0 4px #33363b",
        })}
      />
    </>
  );
}

function Car({ width, height }: Drawn) {
  const vent = (left: number) => (
    <div
      style={box(left, 170, 130, height - 420, {
        borderRadius: 22,
        background:
          "repeating-linear-gradient(#0b0c0e 0 22px, #2b2e33 22px 30px)",
        boxShadow: "0 0 0 5px #3a3e45",
      })}
    />
  );
  return (
    <>
      <div
        style={box(0, 0, width, height, {
          borderRadius: "240px 240px 56px 56px / 120px 120px 56px 56px",
          background: "linear-gradient(#34383f, #1c1e22 58%, #131417)",
          boxShadow: "inset 0 10px 0 #4a4f58",
        })}
      />
      {vent(40)}
      {vent(width - 170)}
      <div
        style={box(192, 78, width - 384, height - 192, {
          borderRadius: 30,
          background: "#050506",
          boxShadow: "0 0 0 4px #3a3e45",
        })}
      />
      {[-150, 0, 150].map((at) => (
        <div
          key={at}
          style={box(width / 2 + at - 28, height - 88, 56, 56, {
            borderRadius: 56,
            background: "linear-gradient(#454a52, #24272b)",
            boxShadow: "0 0 0 5px #0d0e10",
          })}
        />
      ))}
    </>
  );
}

function Kiosk({ width, height }: Drawn) {
  return (
    <>
      <div
        style={box(width * 0.05, height - 60, width * 0.9, 60, {
          borderRadius: "16px 16px 8px 8px",
          background: "#2c2f34",
        })}
      />
      <div
        style={box(0, 0, width, height - 50, {
          borderRadius: "90px 90px 24px 24px",
          background: "linear-gradient(90deg, #4a4e56, #5b6069 45%, #3f434a)",
        })}
      />
      <div
        style={box(52, 126, width - 104, height - 430, {
          borderRadius: 24,
          background: "#08090a",
        })}
      />
      <div
        style={box(width / 2 - 60, 62, 120, 16, {
          borderRadius: 16,
          background: "#23262a",
        })}
      />
      <div
        style={box(width / 2 - 190, height - 250, 380, 130, {
          borderRadius: 24,
          background: "#1d2024",
          boxShadow: "inset 0 0 0 5px #6b7079",
        })}
      />
      <div
        style={box(width / 2 - 120, height - 191, 240, 12, {
          borderRadius: 12,
          background: "#6b7079",
        })}
      />
    </>
  );
}

function Body({
  shell,
  platform,
  outer,
  inner,
  left,
}: {
  shell: ShellKind;
  platform: string | undefined;
  outer: Drawn;
  inner: Drawn;
  left: number;
}) {
  switch (shell) {
    case "phone":
      return <Phone {...outer} {...(platform ? { platform } : {})} />;
    case "tablet":
      return (
        <div
          style={box(0, 0, outer.width, outer.height, {
            borderRadius: 44,
            background: INK,
          })}
        />
      );
    case "watch":
      return <Watch {...outer} />;
    case "browser":
      return <Bar {...outer} tall={60} address />;
    case "window":
      return <Bar {...outer} tall={44} address={false} />;
    case "menu-bar":
      return <MenuBar {...outer} icon={left + inner.width / 2} />;
    case "tv":
      return <Tv {...outer} />;
    case "car":
      return <Car {...outer} />;
    case "kiosk":
      return <Kiosk {...outer} />;
    case "none":
      return null;
  }
}

/**
 * Draws a screen in the device it is for, shell and all, as large as the box allows. Off, or for a
 * screen with no device to draw, it is the plain rectangle.
 */
export function DeviceShell({
  shell,
  platform,
  width,
  height,
  on,
  maxWidth,
  maxHeight,
  children,
}: DeviceShellProps) {
  const drawn = on && shell !== "none";
  const outer = footprint(shell, { width, height }, drawn);
  const fitted = fitInside(outer, { width: maxWidth, height: maxHeight });
  const bar = shell === "browser" || shell === "window";
  return (
    <div
      data-slot="device-shell"
      style={{
        position: "relative",
        flexShrink: 0,
        width: fitted.width,
        height: fitted.height,
        ...(drawn
          ? {}
          : {
              borderRadius: 6,
              overflow: "hidden",
              boxShadow: "0 0 0 1px var(--wb-border-strong)",
            }),
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: "0 auto auto 0",
          width: outer.width,
          height: outer.height,
          transform: `scale(${String(fitted.width / outer.width)})`,
          transformOrigin: "0 0",
        }}
      >
        {drawn ? (
          <Body
            shell={shell}
            platform={platform}
            outer={outer}
            inner={{ width, height }}
            left={outer.left}
          />
        ) : null}
        <div
          style={box(outer.left, outer.top, width, height, {
            overflow: "hidden",
            ...(drawn
              ? { borderRadius: bar ? "0 0 14px 14px" : CORNERS[shell] }
              : {}),
            ...(drawn && shell === "menu-bar"
              ? { boxShadow: "0 0 0 1px #00000026, 0 18px 44px #1f2c2759" }
              : {}),
          })}
        >
          {children}
        </div>
      </div>
    </div>
  );
}
