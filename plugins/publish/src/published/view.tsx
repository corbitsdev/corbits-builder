import { useId, useState } from "react";
import { Clock, Ellipsis, ExternalLink, Globe } from "lucide-react";
import type { ScreenViewProps } from "@corbits-builder/plugin-ui/screen";
import type { PublishHolding } from "@corbits-builder/publish-contract";
import { Button, EmptyState } from "@corbits/react-ui";
import {
  Menu,
  MenuContent,
  MenuItem,
  MenuTrigger,
} from "@corbits/react-ui/ui/menu";
import { Address } from "../said.tsx";
import { text } from "./definition.ts";
import type { PublishKeepNotice, Publishing } from "./state.ts";
import styles from "./view.module.css";

type Props = ScreenViewProps<unknown, unknown, Publishing>;

// What a button does: runs one of the plugin's tasks.
type Run = (action: string, input?: Record<string, unknown>) => void;

/**
 * The way to keep an app on a temporary account, and to say whether it was kept. The link works
 * like a password, so it is never shown or put in an address: the button opens it in a new tab.
 * Before the deadline the only offer is to keep it. After the deadline the records cannot tell, so
 * the person says which, and either answer clears the notice.
 */
function KeepApp({
  keep,
  run,
  busy,
}: {
  keep: PublishKeepNotice;
  run: Run;
  busy: boolean;
}) {
  const say = (label: string, onClick: () => void) => (
    <Button type="button" variant="outline" disabled={busy} onClick={onClick}>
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
        <Button type="button" variant="outline" disabled={busy} onClick={onYes}>
          {busy ? text.keep.saving : text.keep.sure.yes}
        </Button>
        <Button
          type="button"
          variant="outline"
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
 * Where a target set up hosting for the app and what it costs. Only the target's own tools clear it,
 * once its provider confirms it is gone. For hosting the person removed themselves, its menu lets
 * them say so, asking twice, because saying it by mistake hides a real cost.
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
  const [confirming, setConfirming] = useState(false);
  return (
    <span className={styles.fact} data-slot="publish-holding">
      <span>
        {published
          ? words.hosted(holding.place, holding.costs)
          : words.since(holding.place, holding.costs, holding.since)}
      </span>
      <Menu
        onOpenChange={(open) => {
          if (!open) setConfirming(false);
        }}
      >
        <MenuTrigger asChild>
          <Button
            type="button"
            variant="ghost"
            size="icon"
            aria-label={words.options(holding.place)}
          >
            <Ellipsis aria-hidden="true" />
          </Button>
        </MenuTrigger>
        <MenuContent align="end">
          {confirming ? (
            <MenuItem
              disabled={busy}
              onSelect={() => run("gone", { what: "holding" })}
            >
              {words.sure(holding.place)}
            </MenuItem>
          ) : (
            <MenuItem
              disabled={busy}
              onSelect={(event) => {
                event.preventDefault();
                setConfirming(true);
              }}
            >
              {words.gone(holding.place)}
            </MenuItem>
          )}
        </MenuContent>
      </Menu>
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
  const { release, keep, holding } = data;
  const held =
    holding === null ? null : (
      <HeldFacts
        holding={holding}
        published={release !== null}
        run={run}
        busy={submitting}
      />
    );
  return (
    <div className={styles.stack} data-slot="publish-notices">
      {keep === null ? null : (
        <div className={styles.notice} data-slot="publish-keep">
          <KeepApp keep={keep} run={run} busy={submitting} />
        </div>
      )}
      {release === null && held === null ? null : (
        <div className={styles.state} data-slot="publish">
          <EmptyState
            icon={<Globe />}
            title={release === null ? text.hosting : text.published}
            description={
              <span className={styles.lines}>
                {release === null ? null : (
                  <>
                    <Address
                      url={release.url}
                      label={text.addressLabel(release.url)}
                    />
                    <span>{text.publishedAt(release.at)}</span>
                  </>
                )}
                {held}
              </span>
            }
            action={
              release === null ? undefined : (
                <Button asChild variant="outline">
                  <a href={release.url} target="_blank" rel="noreferrer">
                    <ExternalLink size={16} aria-hidden="true" />
                    {text.open}
                  </a>
                </Button>
              )
            }
          />
        </div>
      )}
      {fault === undefined ? null : (
        <p className={styles.fault} role="alert">
          {fault}
        </p>
      )}
    </div>
  );
}

export default Published;
