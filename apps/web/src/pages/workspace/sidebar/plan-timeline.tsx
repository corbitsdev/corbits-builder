import {
  Fragment,
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent,
} from "react";
import { WorkingText } from "../../../components/primitives.tsx";
import { wording } from "../../../config.ts";
import { useElapsedMs } from "../elapsed.ts";
import { SidebarScroll } from "../../../components/sidebar-shell/sidebar-shell.tsx";
import { SidebarHeading } from "./sidebar-heading.tsx";
import rowStyles from "./sidebar-row.module.css";
import styles from "./plan-timeline.module.css";

const words = wording.projectShell;

/** Where a step of the plan stands, as its row marks it. */
export type SidebarStepState =
  | "to_do"
  | "running"
  | "needs_you"
  | "done"
  | "failed"
  | "declined";

export type SidebarStep = {
  id: string;
  name: string;
  state: SidebarStepState;
  /** Builder asks before it starts the step; null once that can no longer change. */
  askFirst: boolean | null;
  /** The person declined the step; null where it cannot be declined. */
  declined: boolean | null;
};

/** One step of the plan. A step that makes nothing is listed as much as one that makes something. */
export type SidebarRow = {
  id: string;
  name: string;
  state: SidebarStepState;
  /** The tab of what it made, which the row opens; null while there is nothing to show. */
  opens: string | null;
  /** When the step started, so a running one counts up from it; null before it has. */
  startedAt: string | null;
  /** The run's last activity, or why it failed; null while it has said none. */
  summary: string | null;
  /** The steps the row covers; the next one to do says whether Builder pauses before it. */
  steps: readonly SidebarStep[];
  /** What a click on it opens wherever it stands; absent, it opens what it made while it waits. */
  onOpen?: () => void;
};

export type PlanTimelineProps = {
  plan: readonly SidebarRow[];
  /** The step opened from the plan, which is marked; null while none is. */
  selected: string | null;
  /**
   * The document opened from what waits in the prompt box, while it still waits: its step says it
   * waits on the person. Null while nothing was opened that way.
   */
  waitsOn: string | null;
  /** Opens what a step waiting on the person made, on its tab. */
  onOpenStep: (step: string, tab: string) => void;
};

/** What every step takes to hold the tree's one tab stop. */
type StepItemProps = Required<
  Pick<ComponentProps<"li">, "ref" | "tabIndex" | "onFocus">
>;

type StepLineProps = {
  /** Names the line of the step at work, which describes its row. */
  id: string;
  state: SidebarStepState;
  failedWhileWaiting: boolean;
  startedAt: string | null;
};

/** Derived display state for one row, computed once so PlanRow never re-derives or overrides it. */
type RowDisplay = {
  state: SidebarStepState;
  /** True when a failed step also waits on the person, so screen readers announce both. */
  failedWhileWaiting: boolean;
  /** What a click on it does; null while there is nothing to show. */
  onOpen: (() => void) | null;
};

function rowDisplayOf(
  row: SidebarRow,
  waitsOn: string | null,
  onOpenStep: (step: string, tab: string) => void,
): RowDisplay {
  if (row.onOpen !== undefined)
    return { state: row.state, failedWhileWaiting: false, onOpen: row.onOpen };
  if (row.state === "running") {
    return { state: "running", failedWhileWaiting: false, onOpen: null };
  }
  // A stopped or finished step waits on the person while what it made waits in the prompt box.
  const waits =
    row.state === "needs_you" || (row.opens !== null && row.opens === waitsOn);
  if (!waits)
    return { state: row.state, failedWhileWaiting: false, onOpen: null };
  const target = row.opens;
  return {
    state: "needs_you",
    failedWhileWaiting: row.state === "failed",
    onOpen: target === null ? null : () => onOpenStep(row.id, target),
  };
}

function useKeepStepInView(
  hereId: string | null,
  items: React.RefObject<Map<string, HTMLElement>>,
) {
  useEffect(() => {
    const step = hereId === null ? undefined : items.current.get(hereId);
    const scroller = step === undefined ? null : scrollerOf(step);
    if (step === undefined || scroller === null) return;
    const show = () => {
      const box = scroller.getBoundingClientRect();
      const at = step.getBoundingClientRect();
      if (at.top < box.top) scroller.scrollTop -= box.top - at.top;
      else if (at.bottom > box.bottom)
        scroller.scrollTop += at.bottom - box.bottom;
    };
    show();
    const resized = new ResizeObserver(show);
    resized.observe(scroller);
    return () => resized.disconnect();
  }, [hereId, items]);
}

function handlePlanTreeKey(params: {
  event: KeyboardEvent<HTMLUListElement>;
  plan: readonly SidebarRow[];
  rows: readonly { row: SidebarRow; display: RowDisplay }[];
  items: ReadonlyMap<string, HTMLElement>;
  tabStop: string | undefined;
  focus: (id: string) => void;
}) {
  const { event, plan, rows, items, tabStop, focus } = params;
  const on =
    [...items].find(([, element]) => element === event.target)?.[0] ?? tabStop;
  const index = rows.findIndex(({ row }) => row.id === on);
  const entry = rows[index];
  if (entry === undefined || event.altKey || event.metaKey || event.ctrlKey)
    return;
  const move = (to: SidebarRow | undefined) => {
    if (to !== undefined) focus(to.id);
  };
  switch (event.key) {
    case "ArrowDown":
      move(plan[index + 1]);
      break;
    case "ArrowUp":
      move(plan[index - 1]);
      break;
    case "Home":
      move(plan[0]);
      break;
    case "End":
      move(plan.at(-1));
      break;
    case "Enter":
    case " ":
      entry.display.onOpen?.();
      break;
    default: {
      if (event.key.length !== 1) return;
      const letter = event.key.toLowerCase();
      const after = [...plan.slice(index + 1), ...plan.slice(0, index + 1)];
      const found = after.find((each) =>
        each.name.toLowerCase().startsWith(letter),
      );
      if (found === undefined) return;
      focus(found.id);
    }
  }
  event.preventDefault();
}

export function PlanTimeline({
  plan,
  selected,
  waitsOn,
  onOpenStep,
}: PlanTimelineProps) {
  const headingId = `plan-${useId()}`;
  const rows = plan.map((row) => ({
    row,
    display: rowDisplayOf(row, waitsOn, onOpenStep),
  }));
  const items = useRef(new Map<string, HTMLElement>());
  const [focused, setFocused] = useState<string | null>(null);
  // Tab enters at the step last focused, else the first.
  const tabStop =
    focused !== null && plan.some((row) => row.id === focused)
      ? focused
      : plan[0]?.id;
  const focus = (id: string) => {
    setFocused(id);
    items.current.get(id)?.focus();
  };
  const here =
    rows.find(
      ({ display }) =>
        display.state === "running" ||
        display.state === "failed" ||
        display.state === "needs_you",
    ) ?? rows.findLast(({ display }) => display.state === "done");
  useKeepStepInView(here?.row.id ?? null, items);

  const itemProps = (id: string): StepItemProps => ({
    ref: (element) => {
      if (element === null) items.current.delete(id);
      else items.current.set(id, element);
    },
    tabIndex: id === tabStop ? 0 : -1,
    onFocus: (event) => {
      if (event.target === event.currentTarget) setFocused(id);
    },
  });
  return (
    <section className={styles.plan}>
      <SidebarHeading id={headingId}>{words.plan}</SidebarHeading>
      <SidebarScroll>
        <ul
          role="tree"
          aria-labelledby={headingId}
          className={styles.tree}
          onKeyDown={(event) =>
            handlePlanTreeKey({
              event,
              plan,
              rows,
              items: items.current,
              tabStop,
              focus,
            })
          }
        >
          {rows.map(({ row, display }) => (
            <PlanRow
              key={row.id}
              row={row}
              display={display}
              current={row.id === selected}
              {...itemProps(row.id)}
            />
          ))}
        </ul>
      </SidebarScroll>
    </section>
  );
}

/**
 * One step of the plan, as a stop on a timeline: a circle on the line that joins the steps, and the
 * step's name beside it. A step whose work stopped is not shown as an error, and says it waits on
 * the person only while what it made waits in the prompt box; its name for a screen reader then
 * says it stopped as well. The one opened from the plan is shaded. What a run last did is often a
 * tool's own words, so it is kept to the row's tooltip.
 */
function PlanRow({
  row,
  display,
  current,
  ...item
}: {
  row: SidebarRow;
  display: RowDisplay;
  /** It was opened from the plan. */
  current: boolean;
} & StepItemProps) {
  const { state, failedWhileWaiting, onOpen } = display;
  const next = row.steps.find(
    (step) => step.state === "to_do" && step.declined !== true,
  );
  const pauses = state === "to_do" && next?.askFirst === true;
  const said = [row.name];
  if (failedWhileWaiting) said.push(words.stepState.failed);
  if (state === "declined") said.push(words.skipped);
  else said.push(words.stepState[state]);
  if (pauses) said.push(words.pausesFirst);
  // The row's label holds only its name and state, so Working and the time go in its description.
  const lineId = useId();
  let title = row.name;
  if (row.summary !== null) title = `${row.name}: ${row.summary}`;
  let describedBy: string | undefined;
  if (state === "running") describedBy = lineId;
  let ariaCurrent: "page" | undefined;
  if (current) ariaCurrent = "page";
  let dataOpens: string | undefined;
  if (onOpen !== null) dataOpens = "";
  return (
    <li
      role="treeitem"
      aria-level={1}
      aria-label={said.join(", ")}
      aria-describedby={describedBy}
      aria-current={ariaCurrent}
      className={`${rowStyles.row} ${styles.step}`}
      data-state={state}
      data-opens={dataOpens}
      title={title}
      onClick={onOpen ?? undefined}
      {...item}
    >
      <span className={styles.circle} />
      <span className={styles.text}>
        <span className={rowStyles.name}>{row.name}</span>
        <StepLine
          id={lineId}
          state={state}
          failedWhileWaiting={failedWhileWaiting}
          startedAt={row.startedAt}
        />
      </span>
    </li>
  );
}

/** The line under a step's name that says where it stands; none for a step done or still to do. */
function StepLine({ id, state, failedWhileWaiting, startedAt }: StepLineProps) {
  switch (state) {
    case "running":
      return (
        <span id={id} className={styles.doing}>
          <span className={styles.verb}>
            <WorkingText>{words.stepNow.working}</WorkingText>
          </span>
          <RunningFor since={startedAt} />
        </span>
      );
    case "needs_you":
      return (
        <span className={styles.doing}>
          {failedWhileWaiting
            ? words.stepNow.stoppedNeedsReview
            : words.stepNow.needsYou}
        </span>
      );
    case "failed":
      return <span className={styles.doing}>{words.stepNow.stopped}</span>;
    case "declined":
      return <span className={styles.doing}>{words.stepNow.skipped}</span>;
    default:
      return null;
  }
}

/** The nearest box around the element that scrolls; null when none does. */
function scrollerOf(element: HTMLElement) {
  for (let box = element.parentElement; box !== null; box = box.parentElement) {
    const { overflowY } = getComputedStyle(box);
    if (overflowY === "auto" || overflowY === "scroll") return box;
  }
  return null;
}

/**
 * How long a step has run, updated each second. Figures and units are styled apart, and a screen
 * reader gets the time in words.
 */
function RunningFor({ since }: { since: string | null }) {
  const seconds = Math.floor(useElapsedMs(since) / 1000);
  const { parts, spoken } = wording.activity.runningFor(seconds);
  return (
    <span className={styles.clock}>
      <span aria-hidden="true">
        {parts.map(({ figure, unit }, index) => (
          <Fragment key={unit}>
            {index > 0 ? " " : null}
            <span className={styles.figure}>{figure}</span>
            {unit}
          </Fragment>
        ))}
      </span>
      <span className={styles.spoken}>{spoken}</span>
    </span>
  );
}
