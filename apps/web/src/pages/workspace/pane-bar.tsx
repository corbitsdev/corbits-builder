import { Button } from "@corbits/react-ui";
import {
  Menu,
  MenuItem,
  MenuLabel,
  MenuTrigger,
} from "@corbits/react-ui/ui/menu";
import { Check, ChevronDown, ChevronLeft, ChevronRight } from "lucide-react";
import { Fragment, useEffect, useRef, type ReactNode, type Ref } from "react";
import {
  MenuItemLabel,
  MenuPanel,
  MenuTooltip,
  uiIconClass,
} from "../../components/primitives.tsx";
import { wording } from "../../config.ts";
import {
  useStoredPreference,
  writeStoredPreference,
} from "../../lib/stored-preference.ts";
import styles from "./pane-bar.module.css";

export type PaneBarAction = {
  id: string;
  label: string;
  icon?: ReactNode;
  /** Visible words before the icon, for a value such as "v4" or the current screen. */
  text?: string;
  active?: boolean;
  disabled?: boolean;
  onSelect?: () => void;
  /** Readies what onSelect needs, as a pointer or focus reaches the action. */
  onPrepare?: () => void;
  /** Menu items; the action opens them instead of acting. */
  menu?: ReactNode;
  /** A file to download; the action is a link to it instead of acting. */
  href?: string;
  /** A quiet badge that says something about the view rather than acting on it. */
  note?: boolean;
  /** Actions in a strip named by the label that scrolls sideways rather than widen the bar. */
  row?: readonly PaneBarAction[];
  ref?: Ref<HTMLButtonElement>;
};

export type PaneBarGroup = readonly PaneBarAction[];

// Scrolls only the strip, never the pane, so the pressed action stays in sight as it changes.
function ActionRow({
  label,
  actions,
  upright,
}: {
  label: string;
  actions: readonly PaneBarAction[];
  upright: boolean;
}) {
  const row = useRef<HTMLDivElement>(null);
  const pressed = actions.findIndex((item) => item.active);
  // The pressed chip is kept in sight along the strip, across or down as the bar runs.
  useEffect(() => {
    const strip = row.current;
    const chip = strip?.children[pressed] as HTMLElement | undefined;
    if (strip === null || chip === undefined) return;
    const [start, size, scroll, view] = upright
      ? ([
          chip.offsetTop,
          chip.offsetHeight,
          strip.scrollTop,
          strip.clientHeight,
        ] as const)
      : ([
          chip.offsetLeft,
          chip.offsetWidth,
          strip.scrollLeft,
          strip.clientWidth,
        ] as const);
    const to =
      start < scroll
        ? start
        : start + size > scroll + view
          ? start + size - view
          : null;
    if (to === null) return;
    if (upright) strip.scrollTop = to;
    else strip.scrollLeft = to;
  }, [pressed, actions.length, upright]);
  return (
    <div ref={row} className={styles.row} role="group" aria-label={label}>
      {actions.map((item) => (
        <ActionButton key={item.id} action={item} upright={upright} />
      ))}
    </div>
  );
}

function uprightRowMenuAction(
  action: PaneBarAction & { row: readonly PaneBarAction[] },
): PaneBarAction {
  const pressed = action.row.find((item) => item.active);
  return {
    id: action.id,
    label: action.label,
    ...(action.icon === undefined
      ? {
          text: pressed?.text ?? action.label,
          icon: <ChevronDown className={uiIconClass} aria-hidden="true" />,
        }
      : { icon: action.icon }),
    menu: action.row.map((item) => (
      <MenuItem key={item.id} disabled={item.disabled} onSelect={item.onSelect}>
        <MenuItemLabel>
          {item.text ?? item.label}
          {item.active ? (
            <Check className={uiIconClass} aria-label={wording.shownMark} />
          ) : null}
        </MenuItemLabel>
      </MenuItem>
    )),
  };
}

function LeafActionButton({
  action,
  upright,
}: {
  action: PaneBarAction;
  upright: boolean;
}) {
  const words = action.text === undefined ? null : <span>{action.text}</span>;
  const {
    ref: buttonRef,
    active,
    label,
    disabled,
    menu,
    onSelect,
    onPrepare,
    icon,
    href,
  } = action;
  if (href !== undefined) {
    return (
      <Button
        asChild
        variant="ghost"
        size={words === null ? "icon" : "sm"}
        className={styles.action}
      >
        <a href={href} download aria-label={label} title={label}>
          {words}
          {icon}
        </a>
      </Button>
    );
  }
  const button = (
    <Button
      ref={buttonRef}
      type="button"
      variant={active ? "secondary" : "ghost"}
      size={words === null ? "icon" : "sm"}
      className={styles.action}
      aria-label={label}
      // A menu's trigger is named by a tooltip that gives way to its menu.
      title={menu === undefined ? label : undefined}
      disabled={disabled}
      {...(active === undefined ? {} : { "aria-pressed": active })}
      {...(menu === undefined ? { onClick: onSelect } : {})}
      {...(onPrepare === undefined
        ? {}
        : { onPointerEnter: onPrepare, onFocus: onPrepare })}
    >
      {words}
      {icon}
    </Button>
  );
  if (menu === undefined) return button;
  const side = upright ? "left" : "top";
  return (
    <Menu>
      <MenuTrigger asChild>
        <MenuTooltip label={label} side={side}>
          {button}
        </MenuTooltip>
      </MenuTrigger>
      <MenuPanel align="center" side={side}>
        {menu}
      </MenuPanel>
    </Menu>
  );
}

function ActionButton({
  action,
  upright,
}: {
  action: PaneBarAction;
  /** In a bar standing up the window's edge, whose menus open beside it rather than above. */
  upright: boolean;
}) {
  // Standing up the edge, a strip of words would stack into a column of uneven chips, so it is
  // drawn as one button with the others in its menu: the strip's own icon where it has one, as
  // its neighbors are, or else the pressed one's words.
  if (action.row && upright && action.row.some((item) => item.text)) {
    return (
      <LeafActionButton
        upright
        action={uprightRowMenuAction({ ...action, row: action.row })}
      />
    );
  }
  if (action.row)
    return (
      <ActionRow label={action.label} actions={action.row} upright={upright} />
    );
  // Standing up the window's edge, a note with an icon keeps to it so a line of text never widens
  // the strip; pressing the icon shows its words, so they are never only on hover.
  if (
    upright &&
    action.note === true &&
    action.icon !== undefined &&
    action.text !== undefined
  ) {
    const { text, note: _note, ...rest } = action;
    return (
      <LeafActionButton
        action={{ ...rest, menu: <PaneBarTip>{text}</PaneBarTip> }}
        upright
      />
    );
  }
  if (action.note) {
    return (
      <span
        className={styles.note}
        role="status"
        aria-label={action.label}
        title={action.label}
      >
        {action.icon}
        {action.text === undefined ? null : <span>{action.text}</span>}
      </span>
    );
  }
  return <LeafActionButton action={action} upright={upright} />;
}

/** A short note a bar action's menu shows as words rather than items. */
export function PaneBarTip({ children }: { children: ReactNode }) {
  return (
    <MenuLabel className={styles.tip} data-slot="pane-bar-tip">
      {children}
    </MenuLabel>
  );
}

// One choice for every floating bar, kept per viewer: hidden to see the whole page under it.
const FLOATING_KEY = "builder-pane-bar";
const parseFloating = (raw: string) =>
  raw === "shown" || raw === "hidden" ? raw : null;

function FloatingHandle() {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className={styles.handle}
      data-slot="pane-bar-handle"
      aria-label={wording.paneBar.show}
      title={wording.paneBar.show}
      onClick={() => writeStoredPreference(FLOATING_KEY, "shown")}
    >
      <ChevronLeft className={uiIconClass} aria-hidden="true" />
    </Button>
  );
}

export function PaneBar({
  label,
  groups,
  floating = false,
  onFold,
  popover,
  popoverRef,
}: {
  label: string;
  groups: readonly PaneBarGroup[];
  /** Stands up the right edge of a page that fills the pane, and can be folded to a small handle. */
  floating?: boolean;
  /** Runs when the floating bar is folded away. */
  onFold?: (() => void) | undefined;
  /** A panel an action opens just above the bar; passing it, even as null, anchors the bar. */
  popover?: ReactNode;
  /** The anchor around the bar and its popover, so a press on either stays inside it. */
  popoverRef?: Ref<HTMLDivElement> | undefined;
}) {
  const folded =
    useStoredPreference(FLOATING_KEY, parseFloating, "shown") === "hidden";
  const shown = groups.filter((group) => group.length > 0);
  if (shown.length === 0) return null;
  const bar =
    floating && folded ? (
      <FloatingHandle />
    ) : (
      <div
        className={styles.bar}
        data-slot="pane-bar"
        data-floating={floating ? "" : undefined}
        role="toolbar"
        aria-label={label}
      >
        {shown.map((group, index) => (
          <Fragment key={group.map((action) => action.id).join(" ")}>
            {index > 0 ? (
              <span className={styles.rule} aria-hidden="true" />
            ) : null}
            {group.map((action) => (
              <ActionButton
                key={action.id}
                action={action}
                upright={floating}
              />
            ))}
          </Fragment>
        ))}
        {floating ? (
          <>
            <span className={styles.rule} aria-hidden="true" />
            <ActionButton
              upright
              action={{
                id: "fold",
                label: wording.paneBar.hide,
                icon: (
                  <ChevronRight className={uiIconClass} aria-hidden="true" />
                ),
                onSelect: () => {
                  writeStoredPreference(FLOATING_KEY, "hidden");
                  onFold?.();
                },
              }}
            />
          </>
        ) : null}
      </div>
    );
  if (popover === undefined) return bar;
  return (
    <div ref={popoverRef} className={styles.anchor}>
      {popover}
      {bar}
    </div>
  );
}
