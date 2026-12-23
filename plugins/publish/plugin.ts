import { definePlugin } from "@corbits-builder/plugin";

export default definePlugin({
  handle: "publish",
  label: "Publish",
  description:
    "Where the app is published, and the person's choice of place and go-ahead to publish or take it down; ready-made publish plans such as publish-to-server do the publishing.",
  when: "The person asks to publish their app or its changes, or to take it down. A ready-made publish plan does the work, one per kind of place; choose picks among several, confirm gives the go-ahead for each publish, and take-down the go-ahead to remove it.",
  removal: "./src/removal.ts",
  values: {
    "publish.release": {
      about:
        'Where the project\'s app was last published, as { "target": the plugin that published it, such as server, "url": the address people open it at, "version": the saved app\'s version that went out, "at": when, as an ISO time, and "replaceable": false when the next publish there makes a new address rather than updating it }; null once it was taken down or is gone, and unset until its first publish.',
      type: "json",
    },
    "publish.plan": {
      about:
        "The handle of the ready-made publish plan the person chose to publish the app by, such as publish-to-server; unset until they choose, as when only one is installed.",
      type: "text",
    },
    "publish.go-ahead": {
      about:
        'The person\'s go-ahead to publish, from publish confirm, as { "plan": the handle of the ready-made plan it is for, "at": when they gave it, as an ISO time }; null once they agreed to take the app down or said nothing is left of that publish, and unset until they give one. It stands until a release is recorded after it. Only the publish plugin\'s screens set it; the person may also clear it from the Publish tab.',
      type: "json",
    },
    "publish.keep": {
      about:
        'The link to keep an app published without an account at its host, as { "link", "until": an ISO time, "place": the host\'s plain name, such as Cloudflare }; none while there is nothing to keep. Only a target\'s own tool sets it; the person clears it from the Publish tab.',
      type: "json",
      private: true,
    },
    "publish.holding": {
      about:
        'Something costing money that a publish target made for the project, such as a rented server, as { "target": the plugin that made it, such as digitalocean, "place": where it is, in plain words, "since": an ISO time, "costs": as the person reads it, such as $6 a month }; none while nothing is held. Only that target\'s own tools set and clear it; the person may also clear it from the Publish tab.',
      type: "json",
    },
    "publish.take-down": {
      about:
        'The person\'s go-ahead to take down what publish targets published or hold, as a list with one { "target", "release": the at of the release shown, "holding": the since of the holding shown, each left out when there was none } for each target; null when they kept it, agreed to publish again or cancelled deleting the project. Only the person\'s answers set it.',
      type: "json",
    },
    "publish.asked": {
      about:
        'The person\'s latest press in the Publish tab to publish the app or take it down, as { "for": "publish" or "takeDown", "at": when, as an ISO time }; null once they chose to keep the app on publish take-down. Only the publish plugin writes it.',
      type: "json",
    },
  },
  actions: {
    choose: {},
    confirm: {
      reads: ["publish.release", "publish.keep"],
    },
    "take-down": {
      reads: ["publish.release", "publish.holding"],
    },
    published: {},
    ask: {},
    kept: {},
    gone: {},
  },
});
