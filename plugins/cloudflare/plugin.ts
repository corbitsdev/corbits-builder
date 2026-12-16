import { definePlan, definePlugin } from "@corbits-builder/plugin";

export const publishToCloudflarePlan = definePlan({
  handle: "publish-to-cloudflare",
  description:
    "Cloudflare: a secure (https) web address of its own. Free to start, and no account needed.",
  when: "The person wants their app published on Cloudflare, with or without a Cloudflare account.",
  guidance: `# Publish an app to Cloudflare

The person ends with their app at its own https address on Cloudflare, and a document that gives it.

1. cloudflare account: they publish without an account, accepting Cloudflare's terms for a temporary one, or save a token for their own.
2. publish confirm: their go-ahead.
3. cloudflare publish: an agent builds the app for Workers, publishes it and proves it answers.

An app made for a server needs converting before it runs on Workers; the workers and serverless skills say how. When the publish reports that, run coder change for it, then publish again under the same go-ahead.

A temporary account lasts about an hour unless the person keeps it from the Publish tab, and each acceptance makes one. Publishing changes later needs their own account, so open cloudflare account first. In their own account, a new publish updates the same address.

To take the app down: publish take-down with this plan's handle, then cloudflare remove, which needs a token for the app's account.`,
  steps: [
    {
      plugin: "cloudflare",
      action: "account",
      title: "Choose how to publish to Cloudflare",
      requires: [],
    },
    {
      plugin: "publish",
      action: "confirm",
      title: "Confirm where your app goes",
      requires: ["app_exists"],
      after: { plugin: "cloudflare", action: "account" },
      input: { plan: "publish-to-cloudflare" },
    },
    {
      plugin: "cloudflare",
      action: "publish",
      title: "Publish the app to Cloudflare",
      requires: ["app_exists"],
      after: { plugin: "publish", action: "confirm" },
    },
  ],
  firstRun:
    "Your app goes on Cloudflare, at a secure (https) web address of its own.",
  takeDown: { plugin: "cloudflare", action: "remove" },
});

export default definePlugin({
  handle: "cloudflare",
  label: "Cloudflare publisher",
  description:
    "Publishes the project's app on Cloudflare Workers at its own https address, in the person's Cloudflare account or a temporary one.",
  when: "The person wants their app published on, checked on or taken off Cloudflare.",
  values: {
    "cloudflare.terms": {
      about:
        "When the person accepted Cloudflare's terms for one new temporary account, as an ISO time. Good for an hour and one account; cleared once that account is made or they publish with their own. Only the Publish to Cloudflare screen sets it.",
      type: "text",
    },
    "cloudflare.site": {
      about:
        'What a publish made on Cloudflare, so the next one updates it: { "account": its id, "script": the worker\'s name, "database"?: its D1 database id, "temporary": whether the account is temporary, "keepUntil"?: when Cloudflare removes a temporary one unless kept, as an ISO time }.',
      type: "json",
    },
  },
  credentials: {
    cloudflare: {
      about: "Your Cloudflare API token",
      origin: "https://api.cloudflare.com",
      sends: "bearer",
      screen: "account",
      notNeededWhile: "cloudflare.terms",
      notNeededMaxAgeMs: 60 * 60 * 1000,
      answers: [
        {
          to: "POST /client/v4/provisioning/previews",
          holds: "result.account.apiToken",
          hides: ["result.claim.url"],
          records: {
            "publish.keep": {
              link: { from: "result.claim.url" },
              until: { from: "result.claim.expiresAt" },
              place: "Cloudflare",
            },
            "cloudflare.terms": null,
          },
        },
      ],
    },
  },
  agents: {
    cloudflare: {
      prompt: "./prompt.md",
      skills: "./skills",
      files: "cloudflare_publish",
    },
  },
  actions: {
    account: {
      reads: [
        "cloudflare.site",
        "publish.release",
        "publish.holding",
        "publish.keep",
        "publish.take-down",
      ],
      host: ["credentials"],
    },
    publish: {
      requires: [["app_exists"]],
      reads: [
        "stack.production",
        "publish.release",
        "cloudflare.site",
        "cloudflare.terms",
      ],
      writes: [
        "publish.release",
        "publish.keep",
        "cloudflare.site",
        "cloudflare.terms",
      ],
      returns: [],
      start: { agent: "cloudflare" },
    },
    remove: {
      reads: [
        "publish.release",
        "publish.holding",
        "publish.keep",
        "publish.take-down",
        "cloudflare.site",
      ],
      writes: ["publish.release", "publish.keep"],
      returns: [],
      start: { agent: "cloudflare" },
    },
  },
  plans: [publishToCloudflarePlan],
});
