import { type } from "arktype";

export const PUBLISH_GROUP = "publish";

// The project value holding the handle of the ready-made publish plan the person chose, when more
// than one is installed.
export const PUBLISH_PLAN = "publish.plan";

// The project value for the person's go-ahead to publish, as { plan, at }: the handle of the
// ready-made plan it is for and when the person gave it. Only the confirm screen writes it; the
// take-down screen clears it once they agree to take the app down. The server lets a target publish
// while no release was recorded after `at`.
export const PUBLISH_GO_AHEAD = "publish.go-ahead";

// The project value for the person's latest press in the Publish tab, to publish the app or take it
// down, as { for, at }. The server's clock dates it. The tab reads it to tell a publish ask origin
// from a take-down ask origin and to recognize a fresh publish press after a recorded release.
export const PUBLISH_ASKED = "publish.asked";

export const PublishAsked = type({
  "+": "reject",
  for: "'publish' | 'takeDown'",
  at: "string.date.iso",
});
export type PublishAsked = typeof PublishAsked.infer;
