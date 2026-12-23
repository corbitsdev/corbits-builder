import { type } from "arktype";
import { parsed } from "@corbits-builder/plugin";

// The kind of the saved app's artifact, whose version a release records.
export { APP_KIND } from "@corbits-builder/schemas/artifact";

// The project value every publish target records its latest release under, so anything that shows
// where the app is published reads one name without naming a plugin.
export const PUBLISH_RELEASE = "publish.release";

// A release as a target records it. url is the address people open, version is the version of the
// saved app artifact (of APP_KIND) that was published, so it compares with the artifact's own, and
// at is when it went out, as an ISO time.
//
// replaceable is false when the next publish to the same target cannot update this release, as
// when it went to an account the person does not hold yet. That publish makes a new app at a new
// address, and this one keeps the earlier version.
//
// The value is null once the app is taken down or gone. The target's tools clear it, and so does
// the person's word that they removed it themselves.
export const PublishRelease = type({
  "+": "reject",
  target: "string > 0",
  url: type("string.url").and(/^https?:\/\//),
  version: "number.integer > 0",
  at: "string.date.iso",
  "replaceable?": "false",
});
export type PublishRelease = typeof PublishRelease.infer;

// The project value with the link the person opens to keep an app that was published without an
// account at its host, and when the link stops working. It is private because the link works like a
// password. A target's tool sets it, and the person's word that they kept the app, or that it is
// gone, clears it. While it is set, the app is not yet theirs.
export const PUBLISH_KEEP = "publish.keep";

// The keep link as a target records it. until is when, as an ISO time, the link stops working and
// the app is removed unless kept. place is the plain name of the place the app went to, where the
// person makes an account to keep it.
export const PublishKeep = type({
  "+": "reject",
  link: type("string.url").and(/^https:\/\//),
  until: "string.date.iso",
  place: "string > 0",
});
export type PublishKeep = typeof PublishKeep.infer;

// The project value a target records while something it made for the project costs money, such as
// a server it rented, whether or not an app is published there yet. Only the target's tools set it,
// once they make that thing, and clear it, once the provider confirms it is gone. The person's word
// that they removed it themselves clears it too. Anything that shows what the project holds reads
// one name without naming a plugin.
export const PUBLISH_HOLDING = "publish.holding";

// What a target holds, as it records it. place is the plain name of where it is, such as "Example
// Host". since is when it was made, as an ISO time. costs, when the target knows it, is the price
// as the person reads it, such as "$6 a month".
export const PublishHolding = type({
  "+": "reject",
  target: "string > 0",
  place: "string > 0",
  since: "string.date.iso",
  "costs?": "string > 0",
});
export type PublishHolding = typeof PublishHolding.infer;

// The project value for the person's go-ahead to publish, as { plan, at }: the handle of the
// ready-made plan it is for and when the person gave it. Only the confirm screen writes it. It is
// cleared once a release is recorded, once they agree to take the app down, and once they say that
// nothing is left of a publish that was not recorded. The server lets a target publish while no
// release was recorded after `at`.
export const PUBLISH_GO_AHEAD = "publish.go-ahead";

export const GoAhead = type({ plan: "string > 0", at: "string.date.iso" });
export type GoAhead = typeof GoAhead.infer;

// The project value with the person's go-ahead to take down what targets published or hold: a list
// with one PublishTakeDown for each target. Only the person's answers write it: their go-ahead on
// the take-down screen or on removing the whole project, or null when they keep it, agree to
// publish again or cancel the removal.
export const PUBLISH_TAKE_DOWN = "publish.take-down";

// A go-ahead to take down what one target recorded, as the person's answer gives it. release and holding are the at of the release
// and the since of the holding that the person was shown, so the go-ahead covers only those. Either
// is absent when the target had none recorded.
export const PublishTakeDown = type({
  "+": "reject",
  target: "string > 0",
  "release?": "string.date.iso",
  "holding?": "string.date.iso",
});
export type PublishTakeDown = typeof PublishTakeDown.infer;
export const PublishTakeDowns = PublishTakeDown.array();

// The release and the holding of one target, by its at and its since, as a take-down covers them.
type Recorded = { release?: string; holding?: string };

/**
 * The recorded release and holding that a take-down of target acts on: each one target recorded,
 * by its at or its since. Empty when it recorded neither, so there is nothing to take down.
 * Everything that shows, asks for or checks a take-down reads what it covers through this.
 */
export function recordedFor(
  target: string,
  release: Pick<PublishRelease, "target" | "at"> | null | undefined,
  holding: Pick<PublishHolding, "target" | "since"> | null | undefined,
): Recorded {
  return {
    ...(release?.target === target ? { release: release.at } : {}),
    ...(holding?.target === target ? { holding: holding.since } : {}),
  };
}

/**
 * Whether the person's go-ahead in publish.take-down still applies to target. It must list target,
 * target must have a release or a holding recorded, and each one recorded must be the one the
 * person was shown. Everything that acts on, checks or shows a requested take-down decides it
 * through this.
 */
export function takeDownStands(
  answer: unknown,
  target: string,
  release: Pick<PublishRelease, "target" | "at"> | null | undefined,
  holding: Pick<PublishHolding, "target" | "since"> | null | undefined,
): boolean {
  const asked = parsed(PublishTakeDowns(answer))?.find(
    (each) => each.target === target,
  );
  if (asked === undefined) return false;
  const now = recordedFor(target, release, holding);
  return (
    (now.release !== undefined || now.holding !== undefined) &&
    (now.release === undefined || now.release === asked.release) &&
    (now.holding === undefined || now.holding === asked.holding)
  );
}

/**
 * Whether a target's take-down tool may act, from the take-down, release and holding values. The
 * coordinator starts the removal once the person agrees, but before the tool acts they may press
 * keep it, or the app may be published again.
 */
export const takeDownAgreed = (
  values: Readonly<Record<string, unknown>>,
  target: string,
) =>
  takeDownStands(
    values[PUBLISH_TAKE_DOWN],
    target,
    parsed(PublishRelease(values[PUBLISH_RELEASE])),
    parsed(PublishHolding(values[PUBLISH_HOLDING])),
  );
