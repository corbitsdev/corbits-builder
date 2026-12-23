// The Publish tab: where publishing the app stands, and the buttons that run the plugin's tasks.
import { useId, useState, type ReactNode } from "react";
import {
  CirclePause,
  Clock,
  CloudOff,
  CloudUpload,
  Ellipsis,
  ExternalLink,
  Globe,
  LoaderCircle,
  TriangleAlert,
} from "lucide-react";
import { MenuPanel } from "@corbits-builder/plugin-ui/menu-panel";
import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import type { PublishHolding } from "@corbits-builder/publish-contract";
import { Button, EmptyState } from "@corbits/react-ui";
import { Menu, MenuItem, MenuTrigger } from "@corbits/react-ui/ui/menu";
import { Address } from "../said.tsx";
import { text } from "./definition.ts";
import type { PublishKeepNotice, Publishing } from "./state.ts";
import styles from "./view.module.css";

type Props = ScreenViewProps<unknown, unknown, Publishing>;

// What a button does: runs one of the plugin's tasks.
type Run = (action: string, input?: Record<string, unknown>) => void;

/** A turning circle for work under way, still for a reader who asked for less motion. */
function Spinner() {
  return <LoaderCircle className={styles.spinner} aria-hidden="true" />;
}

/** Opens the published app in a new tab. */
function OpenApp({ url }: { url: string }) {
  return (
    <Button asChild variant="outline">
      <a href={url} target="_blank" rel="noreferrer">
        <ExternalLink size={16} aria-hidden="true" />
        {text.open}
      </a>
    </Button>
  );
}

/**
 * The way to keep an app on a temporary account, and to say whether it was kept. The link works
 * like a password, so it is never shown or put in an address: the button opens it in a new tab.
 * Before the deadline the only offer is to keep it. After the deadline the records cannot tell, so
 * the person says which, and either answer clears the notice. again is the button to publish once
 * more after the deadline, because the state below offers none then.
 */
function KeepApp({
  keep,
  again,
  run,
  busy,
}: {
  keep: PublishKeepNotice;
  again: ReactNode;
  run: Run;
  busy: boolean;
}) {
  const say = (label: string, onClick: () => void) => (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy}
      onClick={onClick}
    >
      {label}
    </Button>
  );
  if (keep.passed)
    return (
      <section className={styles.banner} aria-label={text.keep.passed.heading}>
        <p className={styles.heading}>{text.keep.passed.heading}</p>
        <p>{text.keep.passed.lead(keep.place)}</p>
        <div className={styles.keepFoot}>
          <p className={styles.note}>{text.keep.passed.which}</p>
          {say(busy ? text.keep.saving : text.keep.kept, () => run("kept"))}
          {say(text.keep.passed.gone, () => run("gone", { what: "keep" }))}
        </div>
        {again === null ? null : (
          <div className={styles.keepFoot} data-again="">
            <p className={styles.note}>{text.keep.passed.again}</p>
            {again}
          </div>
        )}
      </section>
    );
  return (
    <section className={styles.banner} aria-label={text.keep.heading}>
      <div className={styles.keepHead}>
        <p className={styles.heading}>{text.keep.heading}</p>
        <p className={styles.left} role="timer">
          <Clock size={14} aria-hidden="true" />
          {text.keep.left(keep.minutesLeft)}
        </p>
      </div>
      <p>{text.keep.lead(keep.place)}</p>
      <p className={styles.note}>{text.keep.share}</p>
      <div className={styles.keepFoot}>
        {keep.link === undefined ? null : (
          <Button
            type="button"
            size="sm"
            onClick={() =>
              window.open(keep.link, "_blank", "noopener,noreferrer")
            }
          >
            {text.keep.action}
          </Button>
        )}
        <AskedTwice place={keep.place} onYes={() => run("kept")} busy={busy} />
      </div>
    </section>
  );
}

/** Says a publish may have left something Builder cannot see, until the person says nothing is left. */
function Unfinished({ run, busy }: { run: Run; busy: boolean }) {
  const words = text.unfinished;
  return (
    <section className={styles.banner} aria-label={words.heading}>
      <p className={styles.heading}>{words.heading}</p>
      <p>{words.lead}</p>
      <div className={styles.keepFoot}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => run("gone", { what: "unfinished" })}
        >
          {words.gone}
        </Button>
      </div>
    </section>
  );
}

/**
 * Records that the person kept the app, asking twice first, because clearing the notice loses the
 * only way back to the link. The second ask replaces the first, with focus on the answer that
 * changes nothing. Going back returns focus to where it was.
 */
function AskedTwice({
  place,
  onYes,
  busy,
}: {
  place: string;
  onYes: () => void;
  busy: boolean;
}) {
  const [sure, setSure] = useState(false);
  const [back, setBack] = useState(false);
  const lead = useId();
  const notYet = () => {
    setSure(false);
    setBack(true);
  };
  // While it saves, the answer given stays on screen.
  if (!sure && !busy)
    return (
      <div className={styles.already}>
        <p className={styles.note}>{text.keep.already}</p>
        <Button
          type="button"
          variant="outline"
          size="sm"
          autoFocus={back}
          onClick={() => setSure(true)}
        >
          {text.keep.kept}
        </Button>
      </div>
    );
  return (
    <div
      className={styles.sure}
      role="group"
      aria-labelledby={lead}
      data-slot="publish-sure"
      onKeyDown={(event) => {
        if (event.key === "Escape" && !busy) notYet();
      }}
    >
      <p className={styles.note} id={lead}>
        {text.keep.sure.lead(place)}
      </p>
      <div className={styles.actions}>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={onYes}
        >
          {busy ? text.keep.saving : text.keep.sure.yes}
        </Button>
        <Button
          type="button"
          variant="outline"
          size="sm"
          autoFocus
          disabled={busy}
          onClick={notYet}
        >
          {text.keep.sure.notYet}
        </Button>
      </div>
    </div>
  );
}

/**
 * Says something is gone that only the person can know about, such as hosting they removed
 * themselves. It sits in a menu beside the fact it is about and asks twice, because saying it by
 * mistake hides what is still there.
 */
function GoneMenu({
  options,
  gone,
  sure,
  onGone,
  busy,
}: {
  options: string;
  gone: string;
  sure: string;
  onGone: () => void;
  busy: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  return (
    <Menu
      onOpenChange={(open) => {
        if (!open) setConfirming(false);
      }}
    >
      <MenuTrigger asChild>
        <Button type="button" variant="ghost" size="icon" aria-label={options}>
          <Ellipsis aria-hidden="true" />
        </Button>
      </MenuTrigger>
      <MenuPanel align="end">
        {confirming ? (
          <MenuItem disabled={busy} onSelect={onGone}>
            {sure}
          </MenuItem>
        ) : (
          <MenuItem
            disabled={busy}
            onSelect={(event) => {
              event.preventDefault();
              setConfirming(true);
            }}
          >
            {gone}
          </MenuItem>
        )}
      </MenuPanel>
    </Menu>
  );
}

/**
 * Where a target set up hosting for the app and what it costs, as a plain fact of the state, because
 * publishing there means paying for hosting. Only the target's own tools clear it, once its provider
 * confirms it is gone. For hosting the person removed themselves, its menu lets them say so.
 */
function HeldFacts({
  holding,
  published,
  run,
  busy,
}: {
  holding: PublishHolding;
  published: boolean;
  run: Run;
  busy: boolean;
}) {
  const words = text.holding;
  return (
    <span className={styles.fact} data-slot="publish-holding">
      <span>
        {published
          ? words.hosted(holding.place, holding.costs)
          : words.since(holding.place, holding.costs, holding.since)}
      </span>
      <GoneMenu
        options={words.options(holding.place)}
        gone={words.gone(holding.place)}
        sure={words.sure(holding.place)}
        onGone={() => run("gone", { what: "holding" })}
        busy={busy}
      />
    </span>
  );
}

export function Published({
  prepared: { data },
  act,
  submitting,
  fault,
}: Props) {
  // The room hands every screen it shows on its own the way to run the plugin's tasks.
  if (act === undefined)
    throw new Error("The Publish tab is shown without act");
  const run: Run = (action, input) => {
    void act(action, input);
  };
  // In the keep notice the button is the notice's own size, beside its other answers.
  const press = (label: string, size?: "sm") => (
    <Button
      type="button"
      size={size}
      disabled={submitting}
      onClick={() => run("ask", { for: "publish" })}
    >
      <CloudUpload size={16} aria-hidden="true" />
      {label}
    </Button>
  );
  const offer = data.takeDown ? (
    <div className={styles.takeDown} data-slot="publish-take-down">
      <p className={styles.note}>{text.takeDown.note}</p>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        disabled={submitting}
        onClick={() => run("ask", { for: "takeDown" })}
      >
        <CloudOff size={16} aria-hidden="true" />
        {text.takeDown.action}
      </Button>
    </div>
  ) : null;
  return (
    <div className={styles.stack} data-slot="publish-notices">
      {data.keep === null ? null : (
        <div className={styles.notice} data-slot="publish-keep">
          <KeepApp
            keep={data.keep}
            again={
              data.state.state === "published"
                ? press(text.keep.passed.action, "sm")
                : null
            }
            run={run}
            busy={submitting}
          />
        </div>
      )}
      {data.unfinished ? (
        <div className={styles.notice} data-slot="publish-unfinished">
          <Unfinished run={run} busy={submitting} />
        </div>
      ) : null}
      <Standing
        state={data.state}
        unfinished={data.unfinished}
        press={press}
        shared={{ holding: data.holding, run, busy: submitting, fault }}
      />
      {offer}
    </div>
  );
}

// The states drawn alike: an icon, a title, a lead with where the app is hosted below it, and the
// publish button for a state that offers one.
const PLAIN = {
  needsYou: { icon: <CirclePause />, role: "status" },
  publishing: { icon: <Spinner />, role: "status" },
  takingDown: { icon: <Spinner />, role: "status" },
  stalled: { icon: <CirclePause />, role: undefined },
  failed: { icon: <TriangleAlert />, role: "alert" },
  unpublished: { icon: <CloudUpload />, role: undefined },
} as const;

// What every state draws alike: where the app is hosted, the way to run the plugin's tasks, whether
// one is under way, and a press that did not go through.
type Shared = {
  holding: PublishHolding | null;
  run: Run;
  busy: boolean;
  fault: string | undefined;
};

/**
 * One state of publishing: its icon and title; its lead, where the app is and when it went out, and
 * where it is hosted while that is recorded; and its action. A press that did not go through is said
 * under the action, the one most presses come from, rather than at the foot of the tab.
 */
function StateView({
  icon,
  title,
  lead,
  out,
  action,
  role,
  shared: { holding, run, busy, fault },
}: {
  icon: ReactNode;
  title: string;
  lead?: string | undefined;
  out?: { url: string; at: string } | undefined;
  action?: ReactNode;
  role?: "status" | "alert" | undefined;
  shared: Shared;
}) {
  return (
    <div className={styles.state} role={role} data-slot="publish">
      <EmptyState
        icon={icon}
        title={title}
        description={
          <span className={styles.lines}>
            {lead === undefined ? null : <span>{lead}</span>}
            {out === undefined ? null : (
              <>
                <Address url={out.url} label={text.addressLabel(out.url)} />
                <span>{text.publishedAt(out.at)}</span>
              </>
            )}
            {holding === null ? null : (
              <HeldFacts
                holding={holding}
                published={out !== undefined}
                run={run}
                busy={busy}
              />
            )}
          </span>
        }
        action={
          fault === undefined ? (
            action
          ) : (
            <>
              {action}
              <p className={styles.fault} role="alert">
                {fault}
              </p>
            </>
          )
        }
      />
    </div>
  );
}

/** What the publishing state shows, below the keep link while there is one. */
function Standing({
  state: publish,
  unfinished,
  press,
  shared,
}: {
  state: Publishing["state"];
  unfinished: boolean;
  press: (label: string) => ReactNode;
  shared: Shared;
}) {
  if (publish.state === "published")
    return (
      <StateView
        icon={<Globe />}
        title={text.published.title}
        out={publish}
        action={<OpenApp url={publish.url} />}
        shared={shared}
      />
    );
  if (publish.state === "changes")
    return (
      <StateView
        icon={<Globe />}
        title={text.changes.title}
        lead={text.changes.lead}
        out={publish}
        action={press(text.changes.action)}
        shared={shared}
      />
    );
  if (publish.state === "takeDownFailed") {
    const words = text.takeDownFailed;
    const { run, busy } = shared;
    // A failed take-down is retried by asking for it again, never by publishing. Its menu, for a
    // release the person removed themselves, stands with the button as the other way on.
    const retry = (
      <Button
        type="button"
        disabled={busy}
        onClick={() => run("ask", { for: "takeDown" })}
      >
        {words.action}
      </Button>
    );
    return (
      <StateView
        icon={<TriangleAlert />}
        title={words.title}
        lead={words.lead}
        action={
          publish.released ? (
            <span className={styles.withMenu}>
              {retry}
              <GoneMenu
                options={words.options}
                gone={words.gone}
                sure={words.sure}
                onGone={() => run("gone", { what: "release" })}
                busy={busy}
              />
            </span>
          ) : (
            retry
          )
        }
        role="alert"
        shared={shared}
      />
    );
  }
  const { icon, role } = PLAIN[publish.state];
  const words = text[publish.state];
  return (
    <StateView
      icon={icon}
      title={words.title}
      lead={
        unfinished && "leadUnfinished" in words
          ? words.leadUnfinished
          : words.lead
      }
      action={"action" in words ? press(words.action) : undefined}
      role={role}
      shared={shared}
    />
  );
}

export default Published;
