# Publishing to Cloudflare

Builder published this app to Cloudflare. This folder does the same from any Mac or Linux computer,
without Builder. Builder rewrites its files here each time it publishes.

## What you need

- Node.js, which comes with `npx`. The first publish fetches Cloudflare's `wrangler` tool with it.
- The tools the app itself builds with, such as Bun.
- A Cloudflare account. Sign in once with `npx wrangler login`. Or set `CLOUDFLARE_API_TOKEN` to an
  API token, and `CLOUDFLARE_ACCOUNT_ID` too if the token reaches several accounts.

## Publish

From anywhere, run `publish.sh` in this folder:

    sh publish.sh

It installs and builds the app, readies its database, then puts it on Cloudflare. It prints where
people can open it. If a step fails, it stops there and prints why.

In the Cloudflare account Builder published to, this updates the app at the same address and keeps
everything people entered. In another account it makes a new copy with an empty database. In either
account it replaces any app that already has this app's name.

A temporary account Builder made for you is not yours until you keep it. To publish there, first
keep it from the Publish tab in Builder, then sign in to it.

`settings` holds how the app installs and builds, and the name of its database. Builder writes it.

## Take it down

From the app's folder, run `npx wrangler delete`. That removes the app but keeps its database, and
what people entered in it.
