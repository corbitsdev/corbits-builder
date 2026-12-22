import { useState, type ReactNode } from "react";
import { Button, Switch } from "@corbits/react-ui";
import {
  AppWindow,
  Check,
  ChevronDown,
  Circle,
  CircleCheck,
  CircleDot,
  Globe,
  House,
  Mic,
  Monitor,
  Palette,
  PanelLeft,
  PanelTop,
  Plus,
  Settings,
  Smartphone,
  Tablet,
  Tv,
  Car,
  Watch,
  type LucideIcon,
} from "lucide-react";
import { ChoiceSegments } from "@corbits-builder/plugin-ui/choice-segments";
import { PageBack } from "@corbits-builder/plugin-ui/page";
import { StepHeading } from "../../step-heading.tsx";
import { DeviceShell } from "./device-shell.tsx";
import type { Item, Size } from "./fit.ts";
import { footprint, type ShellKind } from "./footprint.ts";
import {
  PRODUCTS,
  titleOf,
  type DataSet,
  type FormFactor,
  type Picture,
  type Product,
} from "./products.tsx";
import styles from "./room.module.css";

export type Review = {
  product: Product;
  dataSet: DataSet;
  onDataSet: (dataSet: DataSet) => void;
  shell: boolean;
  onShell: (shell: boolean) => void;
  approved: ReadonlySet<string>;
  approve: (ids: readonly string[]) => void;
  opened: Picture | undefined;
  open: (picture: Picture | undefined) => void;
};

/** One review of one product: which designs are approved, whether devices are drawn, what is enlarged. */
export function useReview(first: DataSet, shellFirst: boolean): Review {
  const [dataSet, setDataSet] = useState(first);
  const [shell, setShell] = useState(shellFirst);
  const [opened, open] = useState<Picture>();
  const product: Product = PRODUCTS[dataSet];
  const approvedIn = (from: Product) =>
    new Set(from.formFactors.filter((own) => own.approved).map(({ id }) => id));
  const [approved, setApproved] = useState<ReadonlySet<string>>(() =>
    approvedIn(product),
  );
  return {
    product,
    dataSet,
    onDataSet: (next) => {
      setDataSet(next);
      setApproved(approvedIn(PRODUCTS[next]));
      open(undefined);
    },
    shell,
    onShell: setShell,
    approved,
    approve: (ids) => setApproved((current) => new Set([...current, ...ids])),
    opened,
    open,
  };
}

const ICONS: Record<ShellKind, LucideIcon> = {
  phone: Smartphone,
  watch: Watch,
  browser: Globe,
  window: AppWindow,
  "menu-bar": PanelTop,
  tv: Tv,
  car: Car,
  kiosk: Tablet,
  tablet: Tablet,
  none: Monitor,
};

export function FormFactorIcon({ of }: { of: FormFactor }) {
  const Icon = ICONS[of.shell];
  return <Icon size={16} aria-hidden="true" className={styles.icon} />;
}

/** Whether a form factor's design is approved: a mark and a word, the same everywhere. */
export function Mark({
  done,
  bare = false,
}: {
  done: boolean;
  bare?: boolean;
}) {
  const Icon = done ? CircleCheck : Circle;
  const word = done ? "Approved" : "Waiting";
  return (
    <span className={styles.mark} data-done={done || undefined} title={word}>
      <Icon size={14} aria-hidden="true" />
      <span className={bare ? styles.unseen : undefined}>{word}</span>
    </span>
  );
}

/** A form factor's own approval: its mark, and the button while it waits. */
export function Approval({ review, of }: { review: Review; of: FormFactor }) {
  const done = review.approved.has(of.id);
  return (
    <span className={styles.approval}>
      <Mark done={done} />
      {done ? null : (
        <Button
          type="button"
          size="sm"
          variant="secondary"
          onClick={() => review.approve([of.id])}
          aria-label={`Approve ${of.name}`}
        >
          Approve
        </Button>
      )}
    </span>
  );
}

export function FormFactorName({ of }: { of: FormFactor }) {
  return (
    <span className={styles.formFactorName}>
      <FormFactorIcon of={of} />
      {of.name}
    </span>
  );
}

/** Picks a form factor; each carries its approval mark. */
export function FormFactorTabs({
  review,
  choice,
  onChoose,
}: {
  review: Review;
  choice: FormFactor;
  onChoose: (id: string) => void;
}) {
  const { formFactors } = review.product;
  if (formFactors.length < 2)
    return <FormFactorTitle review={review} of={choice} />;
  return (
    <div className={styles.tabs} role="radiogroup" aria-label="Form factor">
      {formFactors.map((own) => (
        <button
          key={own.id}
          type="button"
          role="radio"
          aria-checked={own.id === choice.id}
          onClick={() => onChoose(own.id)}
        >
          <FormFactorIcon of={own} />
          <span>{own.name}</span>
          <Mark done={review.approved.has(own.id)} bare />
        </button>
      ))}
    </div>
  );
}

export function FormFactorTitle({
  review,
  of,
}: {
  review: Review;
  of: FormFactor;
}) {
  return (
    <span className={styles.formFactorTitle}>
      <FormFactorName of={of} />
      <Mark done={review.approved.has(of.id)} />
    </span>
  );
}

const outlineOf = (of: FormFactor, on: boolean) =>
  footprint(of.shell, of, on && of.shell !== "none");

/** The width a picture takes for each pixel of its height, its shell counted. */
export const ratioOf = (of: FormFactor, on: boolean) => {
  const { width, height } = outlineOf(of, on);
  return width / height;
};

export const itemOf = (of: FormFactor, on: boolean, extra = 0): Item => ({
  ratio: ratioOf(of, on),
  extra,
});

/** A small screen may be drawn a little over its real size; anything larger only blurs its picture. */
export const tallestOf = (of: FormFactor, on: boolean) =>
  outlineOf(of, on).height * (of.width < 300 ? 1.35 : of.width < 500 ? 1.1 : 1);

/** One picture in its shell, or plain, as large as the box and its own size allow. */
export function Device({
  picture,
  review,
  box,
  shell = review.shell,
  onPress = () => review.open(picture),
  still = false,
  current = false,
}: {
  picture: Picture;
  review: Review;
  box: Size;
  shell?: boolean;
  onPress?: () => void;
  /** Drawn as a picture alone, inside something that is pressed as a whole. */
  still?: boolean;
  current?: boolean;
}) {
  const { formFactor: of, shot } = picture;
  const drawn = (
    <DeviceShell
      shell={of.shell}
      platform={of.platform}
      width={of.width}
      height={of.height}
      on={shell}
      maxWidth={box.width}
      maxHeight={Math.min(box.height, tallestOf(of, shell))}
    >
      <img className={styles.shot} src={shot.src} alt="" />
    </DeviceShell>
  );
  if (still) return drawn;
  return (
    <button
      type="button"
      className={styles.device}
      onClick={onPress}
      aria-label={`${of.name}: ${titleOf(picture)}`}
      aria-current={current || undefined}
    >
      {drawn}
    </button>
  );
}

export function Caption({
  children,
  quiet,
}: {
  children: ReactNode;
  quiet?: ReactNode;
}) {
  return (
    <span className={styles.caption}>
      {children}
      {quiet === undefined ? null : <span>{quiet}</span>}
    </span>
  );
}

export const countOf = (count: number) =>
  count === 1 ? "1 state" : `${String(count)} states`;

/** The room a layout has once the window, the top row and the prompt box have taken theirs. */
function useRoom() {
  const [room, setRoom] = useState<Size>();
  const ref = (element: HTMLDivElement | null) => {
    if (element === null) return;
    const read = () => {
      const { paddingLeft, paddingRight, paddingTop, paddingBottom } =
        getComputedStyle(element);
      setRoom({
        width:
          element.clientWidth -
          parseFloat(paddingLeft) -
          parseFloat(paddingRight),
        height:
          element.clientHeight -
          parseFloat(paddingTop) -
          parseFloat(paddingBottom),
      });
    };
    const watcher = new ResizeObserver(read);
    watcher.observe(element);
    return () => watcher.disconnect();
  };
  return [ref, room] as const;
}

const HEADING = 116;

/**
 * Builder's window around a layout: the plan at the side, the page's top row, and the prompt box
 * whose button approves. A layout says what stands in the top row and which designs the button is
 * for, and is told how much room is left.
 */
export function Room({
  review,
  middle,
  intro,
  approving,
  children,
}: {
  review: Review;
  middle?: ReactNode;
  /** Given, the page opens on Builder's step heading in place of the small title. */
  intro?: string;
  /** The design in view, when there is one; without it the button is for every design. */
  approving?: FormFactor;
  children: (room: Size) => ReactNode;
}) {
  const [ref, room] = useRoom();
  const { product, approved, opened } = review;
  const several = product.formFactors.length > 1;
  const target = opened?.formFactor ?? approving;
  const waiting = (
    target === undefined ? product.formFactors : [target]
  ).filter(({ id }) => !approved.has(id));
  const verb = !several
    ? "Approve"
    : target !== undefined
      ? `Approve ${target.name}`
      : waiting.length === product.formFactors.length
        ? "Approve all"
        : waiting.length === 1
          ? `Approve ${waiting[0]?.name ?? ""}`
          : `Approve other ${String(waiting.length)}`;
  return (
    <div className={styles.window}>
      <header className={styles.bar}>
        <House size={16} aria-hidden="true" />
        <span className={styles.barOn}>
          <PanelLeft size={16} aria-hidden="true" />
        </span>
        <span className={styles.tab}>{product.name}</span>
        <span className={styles.examples}>
          Example
          <ChoiceSegments
            label="Example product"
            options={(["A", "B", "C", "D"] as const).map((id) => ({
              id,
              label: id,
            }))}
            choice={review.dataSet}
            onChoose={(id) => review.onDataSet(id as DataSet)}
          />
        </span>
        <Settings size={16} aria-hidden="true" />
      </header>
      <aside className={styles.rail}>
        <p>Plan</p>
        <ul>
          <li>
            <Check size={14} aria-hidden="true" /> Choose the look
          </li>
          <li>
            <Check size={14} aria-hidden="true" /> Craft your design
          </li>
          <li data-now="">
            <CircleDot size={14} aria-hidden="true" /> Review the design
          </li>
        </ul>
        <p>Files</p>
        <ul>
          {product.formFactors.map((own) => (
            <li key={own.id}>
              <Palette size={16} aria-hidden="true" /> {own.name}
              <Mark done={approved.has(own.id)} bare />
            </li>
          ))}
        </ul>
      </aside>
      <main className={styles.room}>
        <div className={styles.top}>
          <div className={styles.start}>
            {opened !== undefined ? (
              <PageBack
                label="Back to all screens"
                onClick={() => review.open(undefined)}
              />
            ) : intro === undefined ? (
              <h2>Review your design</h2>
            ) : null}
          </div>
          <div className={styles.middle}>
            {opened === undefined
              ? middle
              : `${opened.formFactor.name} — ${titleOf(opened)}`}
          </div>
          <div className={styles.end}>
            <label className={styles.toggle}>
              <span aria-hidden="true">Device frame</span>
              <Switch
                label="Device frame"
                checked={review.shell}
                onCheckedChange={review.onShell}
              />
            </label>
            <span className={styles.fold}>
              <ChevronDown size={16} aria-hidden="true" />
            </span>
          </div>
        </div>
        <div className={styles.scroll} ref={ref}>
          {room === undefined ? null : opened !== undefined ? (
            <div className={styles.enlarged} style={{ height: room.height }}>
              <Device picture={opened} review={review} box={room} still />
            </div>
          ) : intro === undefined ? (
            children(room)
          ) : (
            <>
              <div className={styles.heading} style={{ height: HEADING }}>
                <StepHeading title="Review your design" intro={intro} />
              </div>
              {children({ width: room.width, height: room.height - HEADING })}
            </>
          )}
        </div>
        <div className={styles.composer}>
          <span className={styles.add}>
            <Plus size={16} aria-hidden="true" />
          </span>
          <span className={styles.prompt}>
            {waiting.length === 0
              ? "Tell me what to change…"
              : "Tell me what to change, or approve…"}
          </span>
          <Mic size={16} aria-hidden="true" />
          <Button
            type="button"
            disabled={waiting.length === 0}
            onClick={() => review.approve(waiting.map(({ id }) => id))}
          >
            {waiting.length === 0
              ? target !== undefined && several
                ? `${target.name} approved`
                : "Approved"
              : verb}
          </Button>
        </div>
      </main>
    </div>
  );
}
