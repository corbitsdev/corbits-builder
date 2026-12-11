import { MenuGroup, MenuItem, MenuLabel } from "@corbits/react-ui/ui/menu";
import { Check, Layers, Palette, PanelsTopLeft, SunMoon } from "lucide-react";
import { lookLayer, overrideCss } from "@corbits-builder/schemas/theme-tokens";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { wording } from "../../../config.ts";
import { InlineNote, MenuItemLabel } from "../../../components.jsx";
import {
  FrameScreens,
  FrameShown,
  fromFrame,
  INDEX_PAGE,
  MAX_SCREEN_CHARS,
  screenPage,
  type DesignFiles,
  type MockupScreen,
} from "./design-bundle.ts";
import { DevicePreview, type PreviewDevice } from "./device-preview.tsx";
import { lookTokens, mockupLook, type LookTweaks } from "./mockup-look.ts";
import type { TweakPanelProps } from "./mockup-tweaks.view.tsx";
import type { PaneBarAction, PaneBarGroup } from "../pane-bar.tsx";
import styles from "./design-preview.module.css";

/**
 * The designer's mockup as the person reviews it: a bundle page with its stylesheet inlined, run
 * in a frame that allows scripts (hash navigation and the state switcher) but stays cross-origin,
 * so it cannot reach the workspace or the session.
 */

export type MockupFrameViewProps = {
  files: DesignFiles;
  device: PreviewDevice;
  onDevice: (device: PreviewDevice) => void;
  /** Pane bar groups before the mockup's own screens (the draft's badge). */
  leading?: readonly PaneBarGroup[];
  trailing?: readonly PaneBarGroup[];
  /** Fills its container edge to edge, as a pane's whole page. */
  fill?: boolean;
  /** The look panel the bar's palette opens over the page, drawn around the frame's live tweaks. */
  tweakPanel: (panel: TweakPanelProps) => ReactNode;
};

/** A design bundle is read as two views: its written plan (DESIGN.md) and its clickable mockup. */
export type DesignPart = "plan" | "mockup";

export type DesignPreviewViewProps = {
  /** The design's files by path; null when the design cannot be read. */
  files: DesignFiles | null;
  part: DesignPart;
  device: PreviewDevice;
  onDevice: (device: PreviewDevice) => void;
  trailing?: readonly PaneBarGroup[];
  /** The mockup fills its container edge to edge, as a pane's whole page. */
  fill?: boolean;
  tweakPanel: (panel: TweakPanelProps) => ReactNode;
};

const spoken = (name: string) =>
  name.length === 0
    ? name
    : name[0]!.toUpperCase() + name.slice(1).replaceAll("-", " ");

const stateName = (state: string | null) =>
  state === null || state === "populated"
    ? wording.preview.defaultState
    : spoken(state);

const stateHash = (screen: string, state: string | null) =>
  state === null ? `#/${screen}` : `#/${screen}/${state}`;

export function ScreenMenu({
  screens,
  shown,
  goto,
  fitPane,
}: {
  screens: FrameScreens;
  shown: FrameShown | null;
  goto: (hash: string) => void;
  fitPane: (grid: HTMLDivElement | null) => void;
}) {
  const current = screens.find((entry) => entry.screen === shown?.screen);
  return (
    <div className={styles.screenMenu} ref={fitPane}>
      {screens.map((entry) => (
        <MenuGroup
          key={entry.screen}
          className={styles.screenColumn}
          aria-label={spoken(entry.screen)}
        >
          <MenuLabel aria-hidden="true">{spoken(entry.screen)}</MenuLabel>
          {(entry.states.length === 0 ? [null] : entry.states).map((state) => (
            <MenuItem
              key={String(state)}
              onSelect={() => goto(stateHash(entry.screen, state))}
            >
              <MenuItemLabel>
                {stateName(state)}
                {entry === current && shown?.state === state ? (
                  <Check size={14} aria-label={wording.shownMark} />
                ) : null}
              </MenuItemLabel>
            </MenuItem>
          ))}
        </MenuGroup>
      ))}
    </div>
  );
}

/**
 * The bar's menu of the mockup's screens and the shown screen's states, once the page has listed
 * more than one.
 */
export function screenActionsOf(
  screens: FrameScreens,
  shown: FrameShown | null,
): {
  showMenu: boolean;
  states: {
    label: string;
    items: {
      id: string;
      label: string;
      text: string;
      active: boolean;
      hash: string;
    }[];
  } | null;
} {
  const current = screens.find((entry) => entry.screen === shown?.screen);
  const showMenu = screens.length > 1 || (screens[0]?.states.length ?? 0) > 1;
  let states: {
    label: string;
    items: {
      id: string;
      label: string;
      text: string;
      active: boolean;
      hash: string;
    }[];
  } | null = null;
  if (current !== undefined && current.states.length > 1) {
    states = {
      label: wording.preview.states(spoken(current.screen)),
      items: current.states.map((state) => ({
        id: `state:${state}`,
        label: stateName(state),
        text: stateName(state),
        active: shown?.state === state,
        hash: stateHash(current.screen, state),
      })),
    };
  }
  return { showMenu, states };
}

/**
 * The bundle in a frame whose links move between the bundle's own screens. The expanded view
 * opens on the screen the person reached, and closing it brings the inline frame there too.
 */
export function MockupFrameView({
  files,
  device,
  onDevice,
  leading = [],
  trailing = [],
  fill = false,
  tweakPanel,
}: MockupFrameViewProps) {
  const frame = useRef<HTMLIFrameElement>(null);
  const expandedFrame = useRef<HTMLIFrameElement>(null);
  const [route, setRoute] = useState<MockupScreen>({
    page: INDEX_PAGE,
    hash: "",
  });
  const [visit, setVisit] = useState<MockupScreen>({
    page: INDEX_PAGE,
    hash: "",
  });
  const [expandedVisit, setExpandedVisit] = useState<MockupScreen | null>(null);
  const snapshot = useMemo(() => JSON.stringify(files), [files]);
  const [prevSnapshot, setPrevSnapshot] = useState(snapshot);
  if (prevSnapshot !== snapshot) {
    setPrevSnapshot(snapshot);
    setVisit(route);
    if (expandedVisit !== null) setExpandedVisit(route);
  }
  const [screens, setScreens] = useState<FrameScreens>([]);
  const [themed, setThemed] = useState(false);
  const [shown, setShown] = useState<FrameShown | null>(null);
  const [tweaks, setTweaks] = useState<LookTweaks>({});
  const [tweaking, setTweaking] = useState(false);
  const tweakSheet = useRef("");
  useEffect(() => {
    tweakSheet.current = overrideCss(lookLayer(lookTokens(tweaks)));
    const message = { designTweaks: tweakSheet.current };
    frame.current?.contentWindow?.postMessage(message, "*");
    expandedFrame.current?.contentWindow?.postMessage(message, "*");
  }, [tweaks]);
  // Every load is a fresh page (another screen, a refreshed draft, the expanded view), so the
  // tweaks go in again as soon as it reports its screens.
  useEffect(() => {
    const reapply = (event: MessageEvent) => {
      const source = event.source;
      if (
        source !== frame.current?.contentWindow &&
        source !== expandedFrame.current?.contentWindow
      )
        return;
      if (
        (event.data as { designScreens?: unknown } | null)?.designScreens ===
        undefined
      )
        return;
      if (tweakSheet.current.length > 0)
        (source as Window).postMessage(
          { designTweaks: tweakSheet.current },
          "*",
        );
    };
    window.addEventListener("message", reapply);
    return () => window.removeEventListener("message", reapply);
  }, []);
  const closeTweaks = useCallback(() => setTweaking(false), []);
  useEffect(() => {
    const keep = (event: MessageEvent) => {
      const inline = event.source === frame.current?.contentWindow;
      if (!inline && event.source !== expandedFrame.current?.contentWindow)
        return;
      const data = event.data as {
        designScreen?: unknown;
        designPage?: unknown;
        designScreens?: unknown;
        designTheme?: unknown;
        designShown?: unknown;
      } | null;
      const listed = fromFrame(FrameScreens, data?.designScreens);
      if (inline && listed !== null) {
        setScreens(listed);
        setThemed(data?.designTheme === true);
        return;
      }
      const hash = data?.designScreen;
      if (typeof hash !== "string" || hash.length > MAX_SCREEN_CHARS) return;
      if (inline) setShown(fromFrame(FrameShown, data?.designShown));
      const asked = data?.designPage;
      if (typeof asked !== "string") {
        setRoute((prev) => {
          if (prev.hash === hash) return prev;
          return { page: prev.page, hash };
        });
        return;
      }
      const next = { page: asked, hash };
      setRoute(next);
      if (inline) setVisit(next);
      else setExpandedVisit(next);
    };
    window.addEventListener("message", keep);
    return () => window.removeEventListener("message", keep);
  }, []);
  // Rebuilt only when the files change or a link opens another page, so an unchanged refresh
  // leaves the frame alone.
  const look = useMemo(() => mockupLook(files), [files]);
  const html = useMemo(() => screenPage(files, visit), [files, visit]);
  const expandedHtml = useMemo(() => {
    if (expandedVisit === null) return undefined;
    return screenPage(files, expandedVisit);
  }, [files, expandedVisit]);
  const tell = useCallback(
    (message: object) =>
      frame.current?.contentWindow?.postMessage(message, "*"),
    [],
  );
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
  let screenGroup: PaneBarAction[] = [];
  if (screenActions.showMenu) {
    screenGroup = [
      ...screenGroup,
      {
        id: "screen",
        label: wording.preview.screen,
        // An icon, not the screen's name: the bar stands up the pane's edge, where a name
        // would widen it. The menu ticks the screen shown.
        icon: <PanelsTopLeft size={16} aria-hidden="true" />,
        menu: (
          <ScreenMenu
            screens={screens}
            shown={shown}
            goto={goto}
            fitPane={fitPane}
          />
        ),
      },
    ];
  }
  if (screenActions.states !== null) {
    screenGroup = [
      ...screenGroup,
      {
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
      },
    ];
  }
  screenGroup = [
    ...screenGroup,
    {
      id: "tweak",
      label: wording.tweak.open,
      icon: <Palette size={16} aria-hidden="true" />,
      active: tweaking,
      onSelect: () => setTweaking((open) => !open),
    },
  ];
  if (themed) {
    screenGroup = [
      ...screenGroup,
      {
        id: "theme",
        label: wording.preview.theme,
        icon: <SunMoon size={16} aria-hidden="true" />,
        onSelect: () => tell({ designToggleTheme: true }),
      },
    ];
  }
  return (
    <DevicePreview
      leading={[...leading, screenGroup]}
      html={html}
      device={device}
      onDevice={onDevice}
      scripts
      frameRef={frame}
      expandedHtml={expandedHtml}
      expandedFrameRef={expandedFrame}
      trailing={trailing}
      fill={fill}
      onFold={closeTweaks}
      overlay={
        tweaking
          ? tweakPanel({
              look,
              tweaks,
              onChange: setTweaks,
              onClose: closeTweaks,
            })
          : null
      }
      onExpandedChange={(open) => {
        if (open) {
          setExpandedVisit(route);
        } else {
          setExpandedVisit(null);
          setVisit(route);
        }
      }}
    />
  );
}

// The written plan as the document page reads it: without the file's front matter (its settings
// block).
export const planPage = (notes: string) =>
  notes.replace(/^\s*---\n[\s\S]*?\n---\n+/, "");

export function DesignPreviewView({
  files,
  part,
  device,
  onDevice,
  trailing = [],
  fill = false,
  tweakPanel,
}: DesignPreviewViewProps) {
  if (!files || files[`designs/${INDEX_PAGE}`] === undefined)
    return <InlineNote>{wording.design.unreadable}</InlineNote>;
  if (part === "mockup")
    return (
      <MockupFrameView
        files={files}
        device={device}
        onDevice={onDevice}
        trailing={trailing}
        fill={fill}
        tweakPanel={tweakPanel}
      />
    );
  // A written plan opens on the document page, so a plan reaches here only when there is none.
  return <InlineNote>{wording.design.noPlan}</InlineNote>;
}
