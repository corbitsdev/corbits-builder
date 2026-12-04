# Publishing to Cloudflare

This folder publishes the app to Cloudflare the way Builder does. It works from any Mac or Linux
computer. Builder rewrites these files each time it publishes.

## What you need

- Node.js. Its `npx` fetches Cloudflare's `wrangler` tool on the first publish.
- The tools the app builds with, such as Bun.
- A Cloudflare account. Sign in once with `npx wrangler login`. Or set `CLOUDFLARE_API_TOKEN`, and
  `CLOUDFLARE_ACCOUNT_ID` too if the token reaches several accounts.

## Publish

    sh publish.sh

It installs and builds the app, updates its database, and puts it on Cloudflare. It prints the
address people open. If a step fails, it stops there and prints why.

- In the account Builder published to, this updates the app at the same address and keeps what
  people entered.
- In another account, it makes a new copy with an empty database.
- In either, it replaces any app in that account with the same name.

A temporary account Builder made is not yours until you keep it. Keep it from the Publish tab in
Builder first, then sign in to it.

`settings` holds how the app installs and builds, and the name of its database.

## Take it down

From the app's folder, run `npx wrangler delete`. That removes the app and keeps its database.
