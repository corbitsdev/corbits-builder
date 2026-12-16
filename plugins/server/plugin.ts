import { definePlan, definePlugin } from "@corbits-builder/plugin";

export const publishToServerPlan = definePlan({
  handle: "publish-to-server",
  description:
    "Your own server: one you already rent. Your hosting provider bills you.",
  when: "The person wants their app published on a server they already rent.",
  guidance: `# Publish an app to the person's own server

The person ends with their app at their server's address, and a document that gives it. Later publishes keep the address.

1. server connect: they give their hosting provider Builder's key and enter the server's address.
2. publish confirm: their go-ahead.
3. server publish: an agent readies the server the first time, publishes the saved app and proves it answers.

When the publish says the server refused the key, open server connect again. When the app fails to install, build or start, it needs a change first.

To take the app down: publish take-down with this plan's handle, then server remove.`,
  steps: [
    {
      plugin: "server",
      action: "connect",
      title: "Connect your server",
      requires: [],
    },
    {
      plugin: "publish",
      action: "confirm",
      title: "Confirm where your app goes",
      requires: ["app_exists"],
      after: { plugin: "server", action: "connect" },
      input: { plan: "publish-to-server" },
    },
    {
      plugin: "server",
      action: "publish",
      title: "Publish the app to your server",
      requires: ["app_exists"],
      after: { plugin: "publish", action: "confirm" },
    },
  ],
  firstRun:
    "Your app goes on your own server, and people open it at the server's IP address. The connection isn't encrypted (no https) yet, so don't use the app for passwords or payments.",
  takeDown: { plugin: "server", action: "remove" },
});

export default definePlugin({
  handle: "server",
  label: "Server publisher",
  description:
    "Publishes the project's app on a Debian or Ubuntu server the person rents, at the server's address.",
  when: "The person wants their app published on, checked on or taken off a server they rent.",
  credentials: {
    server: {
      about: "The key Builder signs in to your server with",
      sends: "ssh",
      screen: "connect",
    },
  },
  agents: {
    server: {
      prompt: "./prompt.md",
      skills: "./skills",
      files: "server_publish",
    },
  },
  actions: {
    connect: {
      host: ["credentials"],
    },
    publish: {
      requires: [["app_exists"]],
      reads: ["stack.production", "publish.release"],
      writes: ["publish.release"],
      returns: [],
      start: { agent: "server" },
    },
    remove: {
      reads: ["publish.release", "publish.take-down"],
      writes: ["publish.release"],
      returns: [],
      start: { agent: "server" },
    },
  },
  plans: [publishToServerPlan],
});
