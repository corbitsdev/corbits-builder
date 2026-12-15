export const PUBLISH_GROUP = "publish";

// The project value holding the handle of the ready-made publish plan the person chose, when more
// than one is installed.
export const PUBLISH_PLAN = "publish.plan";

// The project value for the person's go-ahead to publish, as { plan, at }: the handle of the
// ready-made plan it is for and when the person gave it. Only the confirm screen writes it; the
// take-down screen clears it once they agree to take the app down. The server lets a target publish
// while no release was recorded after `at`.
export const PUBLISH_GO_AHEAD = "publish.go-ahead";
