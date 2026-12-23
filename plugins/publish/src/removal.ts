import {
  defineRemoval,
  parsed,
  preRemovalResult,
  type RemovalBlocker,
  type RemovalRead,
  type Removes,
} from "@corbits-builder/plugin";
import {
  PUBLISH_GO_AHEAD,
  PUBLISH_HOLDING,
  PUBLISH_KEEP,
  PUBLISH_RELEASE,
  PUBLISH_TAKE_DOWN,
  PublishHolding,
  PublishKeep,
  PublishRelease,
  recordedFor,
} from "@corbits-builder/publish-contract";
import { goAheadTarget, PUBLISH_GROUP, unfinishedPublish } from "./go-ahead.ts";
import { text as takeDownText } from "./take-down/definition.ts";

// A temporary account lasts about an hour, so its end is said to the minute, with the time zone.
const moment = (at: string) => {
  const when = new Date(at);
  const time = when.toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "shortOffset",
  });
  const day = when.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
  });
  return `${time} on ${day}`;
};

const text = {
  published: (url: string) => `Take down what is published at ${url}.`,
  held: (place: string) => `Take down what is set up at ${place}.`,
  temporary: (url: string, place: string, until: string) =>
    `The app at ${url} is on a temporary ${place} account. ${place} removes it at ${moment(until)} unless you keep it.`,
  lapsed: (url: string, place: string, until: string) =>
    `The app at ${url} was on a temporary ${place} account until ${moment(until)}. Builder cannot tell whether it was kept. Say which in the Publish tab.`,
  unreachable: (where: string) =>
    `Builder can no longer take down what is at ${where}: the plugin that published it is not installed.`,
  unfinished:
    "A publish was agreed and not recorded as finished, so something may be online that Builder cannot see. Check the account it went to, then say in the Publish tab that nothing is left.",
};

/** What taking down removes and what stops costing money, in the words of the take-down screen. */
const takeDownStatement = (
  release: PublishRelease | undefined,
  holding: PublishHolding | undefined,
  removes: Removes,
) =>
  [
    release === undefined
      ? holding && text.held(holding.place)
      : text.published(release.url),
    removes.what,
    holding &&
      (holding.costs === undefined
        ? takeDownText.held(holding.place)
        : takeDownText.costs(holding.place, holding.costs)),
    removes.entered,
  ]
    .filter((sentence) => sentence !== undefined)
    .join(" ");

/** What each target published or holds, with the go-ahead that covers it and how it is taken down. */
function recorded(project: RemovalRead) {
  const release = parsed(PublishRelease(project.value(PUBLISH_RELEASE)));
  const holding = parsed(PublishHolding(project.value(PUBLISH_HOLDING)));
  const offers = project.plans(PUBLISH_GROUP);
  // An app in an account the person does not hold is out of any take-down's reach.
  const temporary =
    release?.replaceable === false && holding?.target !== release.target
      ? parsed(PublishKeep(project.value(PUBLISH_KEEP)))
      : undefined;
  const targets = new Set(
    [release?.target, holding?.target].filter((target) => target !== undefined),
  );
  return [...targets].map((target) => {
    const released = release?.target === target ? release : undefined;
    const keep = released === undefined ? undefined : temporary;
    return {
      released,
      held: holding?.target === target ? holding : undefined,
      where: released?.url ?? holding?.place ?? target,
      agreed: { target, ...recordedFor(target, release, holding) },
      keep,
      takeDown:
        keep === undefined
          ? offers.find((offer) => offer.takeDown?.plugin === target)?.takeDown
          : undefined,
    };
  });
}

// Everything publishing left, whichever target made it, so that nothing is said twice and a target
// that is no longer installed is still said.
export default defineRemoval({
  preRemovalCheck(project) {
    const blockers = recorded(project).map(
      ({ released, held, where, keep, takeDown }): RemovalBlocker => {
        if (keep !== undefined) {
          const said =
            Date.parse(keep.until) > project.now ? text.temporary : text.lapsed;
          return { statement: said(where, keep.place, keep.until) };
        }
        if (takeDown === undefined)
          return { statement: text.unreachable(where) };
        return {
          statement: takeDownStatement(released, held, takeDown.removes),
          preRemovalAction: {
            plugin: takeDown.plugin,
            action: takeDown.action,
            title: takeDown.removes.title,
          },
        };
      },
    );
    return preRemovalResult([
      ...blockers,
      ...(unfinishedPublish(project) ? [{ statement: text.unfinished }] : []),
    ]);
  },
  // The person agrees to the statements above instead of the take-down screen, so approving saves
  // what that screen saves, for every target at once.
  approval: {
    writes: [PUBLISH_TAKE_DOWN, PUBLISH_GO_AHEAD],
    onApprove(project) {
      const agreed = recorded(project)
        .filter(({ takeDown }) => takeDown !== undefined)
        .map((each) => each.agreed);
      const publishing = goAheadTarget(project);
      return {
        [PUBLISH_TAKE_DOWN]: agreed,
        // A go-ahead to publish elsewhere may have left something, so it stays until the person
        // says what became of it.
        ...(agreed.some(({ target }) => target === publishing)
          ? { [PUBLISH_GO_AHEAD]: null }
          : {}),
      };
    },
    onCancel: () => ({ [PUBLISH_TAKE_DOWN]: null }),
  },
});
