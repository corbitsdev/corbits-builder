import {
  Fragment,
  useState,
  type ComponentProps,
  type ReactElement,
  type ReactNode,
  type Ref,
} from "react";
import { clsx } from "clsx";
import { Slot } from "@radix-ui/react-slot";
import { Loader2, type LucideIcon } from "lucide-react";
import {
  Badge,
  Button as UiButton,
  Select,
  ShimmerText,
  StatusDot,
  type StatusDotTone,
} from "@corbits/react-ui";
import { MenuItem } from "@corbits/react-ui/ui/menu";
import type { TooltipSide } from "@corbits/react-ui/ui/tooltip";
import { Tooltip } from "@corbits-builder/plugin-ui/tooltip";
import corbitsMark from "../assets/corbits-mark.svg";
import { wording } from "../config.ts";
import styles from "./primitives.module.css";

/* lucide sets an icon's size as width and height attributes, which cannot read a CSS variable; a
   class can, so an icon beside interface text takes the interface icon size from styles.css. */
export const uiIconClass = styles.uiIcon;

export type Tone =
  | "success"
  | "okay"
  | "warning"
  | "error"
  | "selected"
  | "info"
  | "loading"
  | "disabled";

const STATE_TONES: Record<
  Tone,
  { badge: "neutral" | "success" | "warning" | "danger"; dot: StatusDotTone }
> = {
  success: { badge: "success", dot: "success" },
  okay: { badge: "success", dot: "success" },
  warning: { badge: "warning", dot: "warning" },
  error: { badge: "danger", dot: "danger" },
  selected: { badge: "neutral", dot: "emphasis" },
  info: { badge: "neutral", dot: "neutral" },
  loading: { badge: "neutral", dot: "emphasis" },
  disabled: { badge: "neutral", dot: "neutral" },
};

/** A data attribute flag: present and empty when on, left off the element when off. */
export function dataFlag(on: boolean) {
  if (on) return "";
  return undefined;
}

/**
 * A state, in the system's own vocabulary: a badge that names it and a dot
 * that marks it. Color is paired with words, always — a reader who cannot see
 * the hue still reads the state.
 */
export function StateLabel({
  tone = "info",
  children,
}: {
  tone?: Tone;
  children: ReactNode;
}) {
  const mapped = STATE_TONES[tone];
  return (
    <Badge tone={mapped.badge}>
      <StatusDot
        label=""
        tone={mapped.dot}
        size="xs"
        live={tone === "loading"}
      />
      {children}
    </Badge>
  );
}

/**
 * A state beside other text, without a badge: a dot and the word that names it.
 * Where a row of states would be a row of dots, the words alone carry the tone.
 */
export function QuietState({
  tone = "info",
  dot = true,
  children,
}: {
  tone?: Tone;
  dot?: boolean;
  children: ReactNode;
}) {
  const mapped = STATE_TONES[tone];
  return (
    <span
      className={styles.quietState}
      data-slot="quiet-state"
      data-tone={tone}
      data-words={dataFlag(!dot)}
    >
      {dot && (
        <StatusDot
          label=""
          tone={mapped.dot}
          size="sm"
          live={tone === "loading"}
        />
      )}
      {children}
    </span>
  );
}

/**
 * The library's button, with the two affordances this app adds.
 *
 * `loading` and `block` are ours; everything about how a button looks, presses
 * and disables is the design system's.
 */
export function Button({
  variant = "outline",
  loading = false,
  disabled = false,
  block = false,
  size = "md",
  onClick,
  children,
  type = "button",
  className,
  ...rest
}: {
  variant?:
    | "primary"
    | "secondary"
    | "outline"
    | "ghost"
    | "link"
    | "destructive";
  loading?: boolean;
  disabled?: boolean;
  /** Fills its container — for the single action that owns a screen. */
  block?: boolean;
  /** Small is for an action beside a heading or in a tight row, and is plainly the lesser button. */
  size?: "sm" | "md";
  onClick?: () => void;
  children: ReactNode;
  type?: "button" | "submit";
  /** Why the control is disabled, or what it does, on hover. */
  title?: string;
  /** A control that opens and closes a panel says so. */
  "aria-expanded"?: boolean;
  "aria-controls"?: string;
  /** Names a control whose words alone do not say what it acts on. */
  "aria-label"?: string;
  /** A caller's own shaping, such as a square control that is its icon alone. */
  className?: string | undefined;
  ref?: Ref<HTMLButtonElement>;
}) {
  const inert = disabled || loading;
  let click = onClick;
  if (inert) click = undefined;
  return (
    <UiButton
      type={type}
      variant={variant}
      className={clsx(block && "w-full", className)}
      size={size}
      disabled={inert}
      aria-busy={loading}
      onClick={click}
      {...rest}
    >
      {loading && <Loader2 className="animate-spin" aria-hidden="true" />}
      {children}
    </UiButton>
  );
}

/**
 * Something about the whole surface that the person should know before going on. A failure with
 * an obvious next move offers it in a `BannerAction` rather than describing it.
 */
export function Banner({
  tone = "warning",
  role = "status",
  icon: Icon,
  title,
  children,
}: {
  tone?: "warning" | "error" | "okay";
  /** An alert interrupts a screen reader; a status waits its turn. */
  role?: "status" | "alert";
  /** Stands before the title in the tone's color, for a banner whose kind reads at a glance. */
  icon?: LucideIcon;
  title: string;
  children?: ReactNode;
}) {
  return (
    <div
      className={styles.banner}
      data-slot="banner"
      data-tone={tone}
      role={role}
    >
      {Icon === undefined ? null : (
        <Icon className={styles.bannerIcon} aria-hidden="true" />
      )}
      <p className={styles.bannerTitle}>{title}</p>
      {/* A div, not a p: banners can carry block children, such as a form,
          and a form inside a p is invalid HTML. */}
      {Boolean(children) && <div className={styles.bannerBody}>{children}</div>}
    </div>
  );
}

/** The way out of a banner, under its words. */
export function BannerAction({ children }: { children: ReactNode }) {
  return (
    <div className={styles.bannerAction} data-slot="banner-action">
      {children}
    </div>
  );
}

/**
 * Words for work under way, such as Thinking or a running step's Working: the text color with a
 * lighter band sweeping through. Without motion they are plain text color.
 */
export function WorkingText({
  role,
  children,
}: {
  role?: "status";
  children: string;
}) {
  return (
    <span className={styles.working}>
      <ShimmerText
        {...(role === undefined ? {} : { role })}
        className={styles.sweep ?? ""}
      >
        {children}
      </ShimmerText>
    </span>
  );
}

/** A short status or explanation in supporting text, beside or under what it is about. */
export function InlineNote({
  as: Tag = "p",
  pill = false,
  role,
  children,
}: {
  /** A span sits within a line of other text rather than a paragraph of its own. */
  as?: "p" | "span";
  /** A note that labels a view, such as which version it shows, in a rounded chip. */
  pill?: boolean;
  role?: "status";
  children: ReactNode;
}) {
  return (
    <Tag
      className={styles.inlineNote}
      data-slot="inline-note"
      data-pill={dataFlag(pill)}
      role={role}
    >
      {children}
    </Tag>
  );
}

/**
 * What went wrong, where it went wrong, with the way to try again when there is one. Read aloud
 * as soon as it appears.
 */
export function Fault({
  onRetry,
  children,
}: {
  onRetry?: (() => void) | undefined;
  children: ReactNode;
}) {
  if (onRetry === undefined)
    return (
      <p className={styles.fault} data-slot="fault" role="alert">
        {children}
      </p>
    );
  return (
    <div className={styles.fault} data-slot="fault" role="alert">
      <p>{children}</p>
      <Button size="sm" variant="outline" onClick={onRetry}>
        {wording.action.retry}
      </Button>
    </div>
  );
}

/** A label stacked above the control it names. */
export function Field({ children }: { children: ReactNode }) {
  return (
    <div className={styles.field} data-slot="field">
      {children}
    </div>
  );
}

/** A field's label line with one small control, a switch or an Add, held at the line's end. */
export function FieldLine({ children }: { children: ReactNode }) {
  return (
    <div className={styles.fieldLine} data-slot="field-line">
      {children}
    </div>
  );
}

/** A menu's panel, the one plugins draw too. */
export { MenuPanel } from "@corbits-builder/plugin-ui/menu-panel";

/**
 * A menu's trigger, named by a tooltip that gives way to the menu. Set inside `MenuTrigger asChild`
 * around the trigger's own button, it hands the menu's props and ref on to that button. Pressing
 * the button quiets the tooltip, and it stays quiet while the menu is open and after it closes,
 * though the menu hands focus back, until the pointer moves over the button again or focus moves
 * on.
 */
export function MenuTooltip({
  label,
  side,
  delay,
  children,
  ...props
}: ComponentProps<typeof Slot> & {
  /** Null for a trigger whose own words say enough for now. */
  label: ReactNode;
  side?: TooltipSide | undefined;
  /** How long the pointer rests on the trigger first, in place of a tooltip's usual time. */
  delay?: number;
  children: ReactElement;
}) {
  const [hint, setHint] = useState(false);
  const [quiet, setQuiet] = useState(false);
  const open =
    props["aria-expanded"] === true || props["aria-expanded"] === "true";
  const hush = () => {
    setQuiet(true);
    setHint(false);
  };
  const wake = () => {
    if (open || !quiet) return;
    setQuiet(false);
    // Drop the hint focus raised, so the tooltip waits for the pointer's usual delay.
    setHint(false);
  };
  return (
    <Tooltip
      label={label}
      side={side}
      {...(delay === undefined ? {} : { delay })}
      open={label !== null && hint && !open && !quiet}
      onOpenChange={setHint}
    >
      <Slot
        {...props}
        onPointerDown={(event) => {
          hush();
          props.onPointerDown?.(event);
        }}
        onKeyDown={(event) => {
          if (["Enter", " ", "ArrowDown"].includes(event.key)) hush();
          props.onKeyDown?.(event);
        }}
        onPointerMove={(event) => {
          wake();
          props.onPointerMove?.(event);
        }}
        onBlur={(event) => {
          wake();
          props.onBlur?.(event);
        }}
      >
        {children}
      </Slot>
    </Tooltip>
  );
}

/** A menu item that destroys or removes something, in the destructive color. */
export function DangerMenuItem(
  props: Omit<ComponentProps<typeof MenuItem>, "className">,
) {
  return <MenuItem {...props} className={styles.danger} />;
}

/** A menu item's words with something that belongs beside them, such as a version's date. */
export function MenuItemLabel({ children }: { children: ReactNode }) {
  return (
    <span className={styles.menuItemLabel} data-slot="menu-item-label">
      {children}
    </span>
  );
}

/** What something does, then the keys that do it too, each drawn as a key; any one of them will do. */
export function KeyHint({
  label,
  keys,
}: {
  label: string;
  keys: readonly string[];
}) {
  return (
    <span className={styles.keyHint} data-slot="key-hint">
      {label}
      <span className={styles.keys}>
        {keys.map((key, index) => (
          <Fragment key={key}>
            {index > 0 && wording.keyHint.or}
            <kbd className={styles.key}>{key}</kbd>
          </Fragment>
        ))}
      </span>
    </span>
  );
}

/**
 * The heading an entry screen opens with, such as Home's, sign-in's or an invitation's: one title
 * at the page's display size, with an optional lead under it.
 */
export function EntryHeading({
  id,
  title,
  lead,
  centered = false,
}: {
  id?: string;
  title: string;
  lead?: string;
  /** Centred over a centred column, as on Home; otherwise at the column's start. */
  centered?: boolean;
}) {
  return (
    <hgroup
      className={styles.entryHeading}
      data-slot="entry-heading"
      data-centered={dataFlag(centered)}
    >
      <h1 id={id}>{title}</h1>
      {lead === undefined ? null : <p>{lead}</p>}
    </hgroup>
  );
}

export function Mark({ size = 26 }: { size?: number }) {
  return (
    <img
      src={corbitsMark}
      width={size}
      height={size}
      alt=""
      aria-hidden="true"
      style={{ display: "block", flex: "none" }}
    />
  );
}

/** The one look for a select or a small action among words: borderless text, highlighted on hover. */
export function QuietSelect(
  props: Omit<ComponentProps<typeof Select>, "className">,
) {
  return (
    <Select
      {...props}
      className={styles.quietControl}
      data-slot="quiet-control"
    />
  );
}

export function QuietButton(
  props: Omit<ComponentProps<"button">, "className" | "type">,
) {
  return (
    <button
      type="button"
      {...props}
      className={styles.quietControl}
      data-slot="quiet-control"
    />
  );
}
