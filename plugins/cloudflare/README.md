# Cloudflare plugin

Owns the Cloudflare publish target, account screen, and `publish-to-cloudflare` plan.

## Actions

- `account`: Lets the user pick a temporary account or save a Cloudflare API token.
- `publish`: Builds the app for Cloudflare Workers, deploys it, and verifies the live URL.
- `remove`: Takes down the deployed app from Cloudflare after user approval.

## Intent

Lets users publish web apps to Cloudflare Workers with or without an account. Records release and keep state through `@corbits-builder/publish-contract`.
