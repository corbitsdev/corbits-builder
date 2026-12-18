import { definePlan, definePlugin } from "@corbits-builder/plugin";

export const publishToDigitalOceanPlan = definePlan({
  handle: "publish-to-digitalocean",
  description:
    "DigitalOcean: Builder sets up a server for you. From $6 a month, billed by DigitalOcean.",
  when: "The person wants their app published on a server Builder makes for them in their own DigitalOcean account.",
  guidance: `# Publish an app to a server Builder makes at DigitalOcean

The person ends with a server in their own DigitalOcean account, their app at its address, and a document that gives it. DigitalOcean bills them monthly until a take-down deletes the server.

1. digitalocean account: they choose size and region, see the monthly price, and sign in with the team that pays.
2. publish confirm: their go-ahead to make the server and publish.
3. digitalocean publish: an agent makes the server the first time, publishes the saved app and proves it answers.

Later publishes go to the same server. When the publish says the price, team or sign-in changed, or the server is gone, open digitalocean account, then publish again under the same go-ahead. When a publish made a server and then failed, ask the person before publishing again, since each server costs money.

To take the app down: publish take-down with this plan's handle, then digitalocean remove, which deletes the server and everything on it.`,
  steps: [
    {
      plugin: "digitalocean",
      action: "account",
      title: "Choose your server and sign in to DigitalOcean",
      requires: [],
    },
    {
      plugin: "publish",
      action: "confirm",
      title: "Confirm where your app goes",
      requires: ["app_exists"],
      after: { plugin: "digitalocean", action: "account" },
      input: { plan: "publish-to-digitalocean" },
    },
    {
      plugin: "digitalocean",
      action: "publish",
      title: "Publish the app to your server",
      requires: ["app_exists"],
      after: { plugin: "publish", action: "confirm" },
    },
  ],
  firstRun:
    "Your app goes on your new server at DigitalOcean, and people open it at the server's IP address. The connection isn't encrypted (no https) yet, so don't use the app for passwords or payments.",
  takeDown: { plugin: "digitalocean", action: "remove" },
});

export default definePlugin({
  handle: "digitalocean",
  label: "DigitalOcean publisher",
  description:
    "Publishes the project's app on a server Builder makes in the person's own DigitalOcean account, at the server's address.",
  when: "The person wants their app published on, checked on or taken off a server Builder makes for them at DigitalOcean.",
  values: {
    "digitalocean.choice": {
      about:
        'The server the person agreed to rent: { "size": DigitalOcean\'s size slug, "region": its region slug, "monthly": the US dollar price they saw, "team": { "id", "name" } that pays, "at": when they agreed, as an ISO time }. Only the Publish to DigitalOcean screen sets it; it is cleared once that server is gone.',
      type: "json",
    },
    "digitalocean.quote": {
      about:
        'DigitalOcean\'s current monthly price for a size when it differs from the one the person saw, as { "size", "monthly" }, so the Publish to DigitalOcean screen shows it.',
      type: "json",
    },
    "digitalocean.server": {
      about:
        'The server Builder made at DigitalOcean: { "id", "name", "team": { "id", "name" } it was made under, "key": the id of Builder\'s ssh key there, "address" once it is up }; cleared once it is gone. Builder saves id and name as DigitalOcean answers; the agent adds the rest.',
      type: "json",
    },
  },
  credentials: {
    digitalocean: {
      about: "Your DigitalOcean sign-in",
      origin: "https://api.digitalocean.com",
      sends: "bearer",
      signIn: {
        authorize: "https://cloud.digitalocean.com/v1/oauth/authorize",
        token: "https://cloud.digitalocean.com/v1/oauth/token",
        revoke: "https://cloud.digitalocean.com/v1/oauth/revoke",
        scopes: [
          "account:read",
          "regions:read",
          "sizes:read",
          "image:read",
          "actions:read",
          "droplet:create",
          "droplet:read",
          "droplet:delete",
          "ssh_key:create",
          "ssh_key:read",
          "ssh_key:delete",
        ],
        client: {
          register: "https://cloud.digitalocean.com/v1/oauth/register",
        },
        account: {
          name: "info.team_name",
          id: "info.team_uuid",
        },
      },
      screen: "account",
      answers: [
        {
          to: "POST /v2/droplets",
          records: {
            "digitalocean.server": {
              id: { from: "droplet.id" },
              name: { from: "droplet.name" },
            },
          },
        },
      ],
    },
    "digitalocean-server": {
      about: "the key to your server at DigitalOcean",
      sends: "ssh",
      provisioned: true,
    },
  },
  agents: {
    digitalocean: {
      prompt: "./prompt.md",
      skills: "./skills",
      files: "digitalocean_publish",
    },
  },
  actions: {
    account: {
      reads: ["digitalocean.choice", "digitalocean.quote", "publish.holding"],
      host: ["credentials"],
    },
    publish: {
      requires: [["app_exists"]],
      reads: [
        "stack.production",
        "publish.release",
        "publish.holding",
        "digitalocean.choice",
        "digitalocean.server",
      ],
      writes: [
        "publish.release",
        "publish.holding",
        "digitalocean.choice",
        "digitalocean.quote",
        "digitalocean.server",
      ],
      provisions: ["digitalocean-server"],
      returns: [],
      start: { agent: "digitalocean" },
    },
    remove: {
      reads: [
        "publish.release",
        "publish.holding",
        "publish.take-down",
        "digitalocean.choice",
        "digitalocean.server",
      ],
      writes: [
        "publish.release",
        "publish.holding",
        "digitalocean.choice",
        "digitalocean.server",
      ],
      provisions: ["digitalocean-server"],
      returns: [],
      start: { agent: "digitalocean" },
    },
  },
  plans: [publishToDigitalOceanPlan],
});
