---
name: cloudflare
description: Publish, check or take down the project's app on Cloudflare Workers through Cloudflare's API, in the person's own account or a temporary one.
---

# Cloudflare Workers

## Outcome

The saved version answers at `https://<name>.<subdomain>.workers.dev/`, with what people entered kept from earlier publishes. A take-down deletes the worker and keeps its database.

## How to check

- After the build, `bun .skills/cloudflare/ready.ts <app>` prints READY. NOT READY means the app needs a change to run on Workers; reply with what it printed.
- After the publish, `bun .skills/cloudflare/live.ts <cloudflare address> <account> <name> <saved version> <app address>` prints LIVE once Cloudflare serves the saved version and the app address answers as `text/html`. Then open the address as the person would; a new worker can take a minute. The same check answers whether the app is up.

## Publish, status and take down

`bun .skills/cloudflare/publish.js <tool> <cloudflare address> <saved version> '<project values>'`

- `tool` is `release` to publish, `status` to see whether the last release answers, or `unpublish` to take the app down.
- `cloudflare address` is the one your credentials note gives for `cloudflare`, the proxy that adds the person's token. You never see a token.
- `saved version` is the saved app's version as the number your prompt gives.
- `project values` is one JSON object of the project values you were given, such as `stack.production`, `publish.release`, `publish.take-down`, `cloudflare.site` and `cloudflare.terms`. Leave out any you were not given. For a long object, put it in a file and pass `@<file>`.

It prints one JSON line and exits 0 when `ok` is true. A release builds a copy of `.inputs/app` with `stack.production`'s `install` and `build`, picks the person's own account or a temporary one, publishes, and waits up to two minutes for the address to answer. It writes what Builder must remember to out/values.json itself; do not write it yourself.

A saved token means the person's own account, and with several the one `cloudflare.site` names. Otherwise a `cloudflare.terms` under an hour old means one temporary account. With neither it answers `no_account_chosen`, and the person chooses on cloudflare account.

- A release that works answers `{ "ok": true, "url" }`, and in a temporary account also `keepWithinMinutes`. Retry a failed release once at most.
- A status answers `state` as `answering`, `not_answering` or `not_published`.
- A take-down needs the person's go-ahead on the take-down screen and their own token. It answers `databaseKept`.

## Report

Write out/document.md. Give the address as a link. In a temporary account, say they keep the app from the Publish tab in time and need that account for later changes. For an app with sign-in, tell them to make their own account first. The keep link and tokens stay out.

## Codes

A failed answer is `{ "ok": false, "code" }` with a few fields. Explain only what the code says, in plain words, never in Cloudflare's terms.

- `emptyTemporaryAccount`: the release failed after a temporary account was made. `keepable`: they can keep it from the Publish tab, but nothing is published in it. `unreachable`: it is out of reach and Cloudflare removes it. Their acceptance is used up, so a new temporary account needs a new one on cloudflare account.
- `not_publishable`: the app does not say how it builds for production. Builder can add that.
- `app_not_saved`: nothing is saved yet.
- `not_fitted`: the app is not made for Workers yet, or its build did not make the files its settings name. Builder changes the app, then they publish again.
- `app_changed`: the app was saved again during the publish. Publish again.
- `install_failed`, `build_failed`, `build_timed_out`: the app did not install or build from a clean copy. Builder fixes the app.
- `too_large`: `limit` says what: `files`, `file_size`, `worker_size` or `build_size`. Builder makes the app smaller.
- `migration_misnamed`, `migration_failed`, `worker_refused`: Builder fixes the app. Nothing visitors see changed.
- `builder_unavailable`, `builder_busy`: a problem on Builder's side. They can try again in a few minutes.
- `no_account_chosen`: they choose on cloudflare account.
- `key_refused`: the token no longer works, or lacks `permission`. They save one on cloudflare account with Workers Scripts Edit, D1 Edit and Account Settings Read.
- `several_accounts`: the token reaches more than one account. They save one made for just the account the app goes in.
- `no_subdomain`: they open Workers & Pages in their Cloudflare dashboard once, then publish again.
- `name_taken`: another app in their account has this name. Builder renames the app, or they delete the other one.
- `account_not_created`, `database_not_created`, `cloudflare_unavailable`: Cloudflare would not do it just now. They can try again later.
- `not_answering_yet`: the app is published and recorded at `url`, but is slow to answer. This is not a failure. Say it may take a little longer, and check once more with `status`.
- `needs_own_account`, `other_account`, `not_published`, `not_agreed`: a take-down cannot go ahead. It needs their own account and token for the account the app is in, something published, and their go-ahead on the take-down screen.
