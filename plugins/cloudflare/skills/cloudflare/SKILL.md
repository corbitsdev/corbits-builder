---
name: cloudflare
description: Publish, check or take down the project's app on Cloudflare Workers through Cloudflare's API, in the person's own account or a temporary one.
---

# Cloudflare Workers

## Outcome

The saved version answers at `https://<name>.<subdomain>.workers.dev/`, with what people entered kept from earlier publishes. A take-down deletes the worker and keeps its database.

## How to check

- After the build, `bun .skills/cloudflare/ready.ts <app>` prints READY. NOT READY means the app needs a change to run on Workers; reply with what it printed.
- After the upload, `bun .skills/cloudflare/live.ts <cloudflare address> <account> <name> <saved version> <app address>` prints LIVE once Cloudflare serves the saved version. Then open the address as the person would; a new worker can take a minute. The same check answers whether the app is up.

## Facts

The `cloudflare` credential takes Cloudflare's paths, such as `/client/v4/accounts`. Answers are `{ success, errors: [{ code, message }], result }`.

**Account.** A saved token means the person's own account: `GET /client/v4/accounts`; with several, the one `cloudflare.site.account` names, or ask. Otherwise a `cloudflare.terms` under an hour old means one temporary account, below. With neither, the person chooses on cloudflare account.

**Publish.** Copy `.inputs/app` and check that `wrangler.jsonc` (JSONC) exists before running `stack.production`'s `install` and `build`; `wrangler.jsonc` holds the fields below. With `A` the account and `S` the `name`, under `/client/v4/accounts/A`:

1. `GET /workers/subdomain` answers `result.subdomain`.
2. With `d1_databases[0]`: reuse `cloudflare.site.database` in the same account, or `POST /d1/database` `{ "name": <database_name> }` for `result.uuid`, recorded in `cloudflare.site` at once. Through `POST /d1/database/<id>/query` `{ "sql" }`, create the `migrations_table` (default `d1_migrations`: `id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT UNIQUE, applied_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP NOT NULL`) if missing, then run each new `.sql` file in `migrations_dir`, in name order, as one query that ends by inserting its name. Stop at the first failure.
3. With `assets`: a manifest `{ "/<path>": { hash, size } }` of `assets.directory` without `*.map`; hash is the first 32 hex digits of SHA-256 of the base64 content, then the extension without its dot. `POST /workers/scripts/S/assets-upload-session` `{ manifest }` answers `result.jwt` and `result.buckets`. Each bucket goes to `POST /workers/assets/upload?base64=true` as multipart, one part per hash (name and filename the hash, base64 content, content type), with `Authorization: Bearer <session jwt>`. The last upload's `result.jwt`, or with no buckets the session's, completes it.
4. `PUT /workers/scripts/S`, multipart. Part `metadata` (JSON): `main_module`, `compatibility_date`, `compatibility_flags`, `assets: { jwt, config: { html_handling, not_found_handling, run_worker_first } }`, and `bindings`: `plain_text` for each var, `NODE_ENV` = `production` and `BUILDER_VERSION` = the saved version, which live.ts reads; `d1` with `name` and `id`; `assets` with `name`. Then the module, named as `main_module`, type `application/javascript+module`.
5. `POST /workers/scripts/S/subdomain` `{ "enabled": true, "previews_enabled": false }`.

**Temporary account.** The person's acceptance covers one account. `POST /client/v4/provisioning/previews/challenge` `{}` answers `challengeToken`, `seed`, `k`, `g`; `bun .skills/cloudflare/solve.ts <seed> <k> <g>` prints the proof; `POST /client/v4/provisioning/previews` `{ "termsOfService": "https://www.cloudflare.com/terms/", "privacyPolicy": "https://www.cloudflare.com/privacypolicy/", "acceptTermsOfService": "yes", challengeToken, "solution": { "checkpoints": <proof> } }` answers `result.account.id` and `result.claim.expiresAt`. Builder keeps the token and keep link and sends the token for you; for about a minute Cloudflare may refuse it with 10000.

**Take down.** `DELETE /client/v4/accounts/<account>/workers/scripts/<script>` from `cloudflare.site`, with the person's own token.

**Record** in out/values.json. Publish: `publish.release` `{ "target": "cloudflare", url, version, at }`, `version` the saved app's version as the number your prompt gives, plus `"replaceable": false` in a temporary account; `cloudflare.site`; in their own account, `publish.keep` and `cloudflare.terms` as `null`. Take-down: `publish.release` and `publish.keep` as `null`.

**Report** in out/document.md: the address as a link; in a temporary account, that they keep the app from the Publish tab in time and need that account for later changes; for an app with sign-in, to make their own account first. The keep link and tokens stay out.

**Codes.** 10000, 401, 403: token refused; the person saves one on cloudflare account with Workers Scripts Edit, D1 Edit and Account Settings Read. 10021: the worker throws at startup. 10027: too large for the plan.
