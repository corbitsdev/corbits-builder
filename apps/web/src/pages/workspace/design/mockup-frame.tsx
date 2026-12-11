import { Layers, PanelsTopLeft } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { wording } from "../../../config.ts";
import {
  FramePoint,
  FrameScreens,
  FrameShown,
  FrameSpot,
  FrameTag,
  type FramePin,
  fromFrame,
  INDEX_PAGE,
  MAX_SCREEN_CHARS,
  screenPage,
  type DesignFiles,
  type MockupScreen,
} from "./design-bundle.ts";
import { screenActionsOf, ScreenMenu } from "./design-preview.view.tsx";
import { DevicePreview, type PreviewDevice } from "./device-preview.tsx";
import { GuiFrame } from "./gui-frame.tsx";
import type { PaneBarAction } from "../pane-bar.tsx";
import styles from "./mockup-frame.module.css";

/**
 * A design bundle in the same sandboxed frame the design pane uses, for a plugin's screen: it
 * passes back the page's screens, the screen shown, the places tagged and the pins pressed, each
 * checked first. The screen tells it when a click should tag a place, and which pins to draw.
 * Given a bar, it is the design pane's own preview: the page filled, its floating bar beside it.
 */

export type MockupFrameProps = {
  files: DesignFiles;
  device: PreviewDevice;
  tagging: boolean;
  onScreens(screens: FrameScreens): void;
  onShown(shown: FrameShown | null): void;
  onTag(tag: FrameTag, spot: FrameSpot): void;
  /** The `#/screen/state` route the page opens on, as the Screen menu moves between them. */
  start?: string;
  pins?: readonly FramePin[];
  onPin?(pin: number, point?: FramePoint): void;
  /**
   * The design pane's floating bar, for a screen that fills the page: the mockup's screens, the
   * device and expand, then the screen's own actions, and a panel they lay over the page.
   */
  bar?:
    | {
        onDevice(device: PreviewDevice): void;
        actions: readonly PaneBarAction[];
        overlay?: ReactNode;
      }
    | undefined;
};

const NO_PINS: readonly FramePin[] = [];

const clampFraction = (value: number) => Math.min(1, Math.max(0, value));

function toPreviewPoint(
  iframe: HTMLIFrameElement | null,
  point: FramePoint,
): FramePoint {
  if (iframe === null) return point;
  const preview = iframe.closest('[data-slot="device-preview"]');
  if (preview === null) return point;
  const frameRect = iframe.getBoundingClientRect();
  const previewRect = preview.getBoundingClientRect();
  if (
    frameRect.width <= 0 ||
    frameRect.height <= 0 ||
    previewRect.width <= 0 ||
    previewRect.height <= 0
  ) {
    return point;
  }
  const x = frameRect.left + point[0] * frameRect.width;
  const y = frameRect.top + point[1] * frameRect.height;
  return [
    clampFraction((x - previewRect.left) / previewRect.width),
    clampFraction((y - previewRect.top) / previewRect.height),
  ];
}

export function MockupFrame({
  files,
  device,
  tagging,
  onScreens,
  onShown,
  onTag,
  start = "",
  pins = NO_PINS,
  onPin,
  bar,
}: MockupFrameProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const [route, setRoute] = useState<MockupScreen>({
    page: INDEX_PAGE,
    hash: start,
  });
  const [visit, setVisit] = useState<MockupScreen>({
    page: INDEX_PAGE,
    hash: start,
  });
  const [prevFiles, setPrevFiles] = useState(files);
  if (prevFiles !== files) {
    setPrevFiles(files);
    setVisit(route);
  }
  // Kept for the bar's screen menu; the screen's own handlers hear the same.
  const [screens, setScreens] = useState<FrameScreens>([]);
  const [shown, setShown] = useState<FrameShown | null>(null);
  // Read by the listener, so a new handler from the view does not resubscribe it.
  const latest = useRef({ tagging, pins, onScreens, onShown, onTag, onPin });
  useEffect(() => {
    latest.current = { tagging, pins, onScreens, onShown, onTag, onPin };
  }, [tagging, pins, onScreens, onShown, onTag, onPin]);
  const tell = useCallback(
    (message: object) =>
      frame.current?.contentWindow?.postMessage(message, "*"),
    [],
  );
  // The page cannot read the host's stylesheet, so its pins get the comment pin's colors from
  // comment.module.css as values. A frame drawn smaller, as on a review tile, has its pins drawn
  // larger by as much, so they keep their size on the screen.
  const pinsMessage = useCallback((drawn: readonly FramePin[]) => {
    const shown = frame.current;
    if (shown === null) return { designPins: drawn };
    let scale = 1;
    if (shown.offsetWidth > 0)
      scale = shown.getBoundingClientRect().width / shown.offsetWidth;
    const token = (name: string) =>
      getComputedStyle(shown).getPropertyValue(name).trim();
    return {
      designPins: drawn,
      designPinLook: {
        "--pin-scale": String(1 / scale),
        "--pin-fill": token("--wb-action"),
        "--pin-text": token("--wb-action-foreground"),
        "--pin-ring": token("--wb-card"),
      },
    };
  }, []);
  useEffect(() => {
    tell({ designTagging: tagging });
  }, [tagging, tell]);
  useEffect(() => {
    tell(pinsMessage(pins));
  }, [pins, tell, pinsMessage]);
  useEffect(() => {
    const hear = (event: MessageEvent) => {
      const source = frame.current?.contentWindow;
      const data: unknown = event.data;
      if (!source || event.source !== source) return;
      if (typeof data !== "object" || data === null) return;
      const heard = latest.current;
      if ("designScreens" in data) {
        const listed = fromFrame(FrameScreens, data.designScreens);
        if (listed === null) return;
        setScreens(listed);
        heard.onScreens(listed);
        // Every load is a fresh page, which starts with tagging off and no pins.
        source.postMessage({ designTagging: heard.tagging }, "*");
        source.postMessage(pinsMessage(heard.pins), "*");
        return;
      }
      if ("designTag" in data) {
        const tag = fromFrame(FrameTag, data.designTag);
        let spot: FrameSpot | null = null;
        if ("designSpot" in data) spot = fromFrame(FrameSpot, data.designSpot);
        if (tag !== null && spot !== null) {
          if (spot.point !== undefined) {
            spot = {
              ...spot,
              point: toPreviewPoint(frame.current, spot.point),
            };
          }
          heard.onTag(tag, spot);
        }
        return;
      }
      if ("designPin" in data) {
        const pin = data.designPin;
        if (typeof pin === "number" && Number.isInteger(pin)) {
          let point: FramePoint | undefined;
          if ("designPoint" in data) {
            const read = fromFrame(FramePoint, data.designPoint);
            if (read !== null) point = toPreviewPoint(frame.current, read);
          }
          heard.onPin?.(pin, point);
        }
        return;
      }
      if (!("designScreen" in data)) return;
      const hash = data.designScreen;
      if (typeof hash !== "string" || hash.length > MAX_SCREEN_CHARS) return;
      const reached =
        "designShown" in data ? fromFrame(FrameShown, data.designShown) : null;
      setShown(reached);
      heard.onShown(reached);
      const page = "designPage" in data ? data.designPage : undefined;
      if (typeof page !== "string") {
        setRoute((prev) => {
          if (prev.hash === hash) return prev;
          return { page: prev.page, hash };
        });
        return;
      }
      const next = { page, hash };
      setRoute(next);
      setVisit(next);
    };
    window.addEventListener("message", hear);
    return () => window.removeEventListener("message", hear);
  }, [pinsMessage]);
  // Rebuilt on the screen the person reached when the files change or a link opens another page.
  const html = useMemo(() => screenPage(files, visit), [files, visit]);
  const goto = useCallback(
    (hash: string) => tell({ designGoto: hash }),
    [tell],
  );
  // Portaled outside the pane, so the grid reads the pane's width when it opens to wrap within it.
  const fitPane = useCallback((grid: HTMLDivElement | null) => {
    const pane = frame.current?.closest('[data-slot="device-preview"]');
    if (grid !== null && pane)
      grid.style.maxWidth = `min(${String(pane.clientWidth)}px, var(--radix-dropdown-menu-content-available-width, 100vw) - 0.75rem)`;
  }, []);
  const screenActions = screenActionsOf(screens, shown);
  const listed: PaneBarAction[] = [];
  if (screenActions.showMenu) {
    listed.push({
      id: "screen",
      label: wording.preview.screen,
      icon: <PanelsTopLeft size={16} aria-hidden="true" />,
      menu: (
        <ScreenMenu
          screens={screens}
          shown={shown}
          goto={goto}
          fitPane={fitPane}
        />
      ),
    });
  }
  if (screenActions.states !== null) {
    listed.push({
      id: "states",
      label: screenActions.states.label,
      icon: <Layers size={16} aria-hidden="true" />,
      row: screenActions.states.items.map((item) => ({
        id: item.id,
        label: item.label,
        text: item.text,
        active: item.active,
        onSelect: () => goto(item.hash),
      })),
    });
  }
  if (bar === undefined)
    return (
      <div className={styles.frame} data-device={device}>
        <GuiFrame html={html} scripts fill frameRef={frame} />
      </div>
    );
  return (
    <DevicePreview
      html={html}
      scripts
      frameRef={frame}
      device={device}
      onDevice={bar.onDevice}
      fill
      leading={listed.length === 0 ? [] : [listed]}
      trailing={bar.actions.length === 0 ? [] : [bar.actions]}
      overlay={bar.overlay}
    />
  );
}
