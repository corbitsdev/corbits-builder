---
name: workers
description: Makes an app publishable on Cloudflare Workers: wrangler.jsonc, the built worker, D1 for its data, and Workers' replacements for Bun and Node features.
---

# Cloudflare Workers

Makes the starter app publishable on Cloudflare Workers. The `serverless` skill gives the two entries; `d1-store.md` gives the storage.

## Outcome

`bun run build` makes `client/dist` and one worker module, `server/dist/worker.js`, described by `wrangler.jsonc` at the app's root. The Cloudflare publish uploads them as they are. `bun run dev`, `bun run start` and Live Preview still run the Bun entry with its JSON files.

## What good looks like

- `bun run typecheck` and `bun run build` pass.
- The built module has a default export, nothing from Bun, `child_process`, `worker_threads`, `bun:sqlite` or a native driver, and is under 3 MB gzipped. The publish's readiness check refuses anything else.
- `grep -c demo-account server/dist/worker.js` prints `0`, so a published app never seeds the demo account. Any other count means something `worker.ts` imports reaches it.
- Routes read settings and secrets from `process.env`, which both entries fill; `c.env` is empty under Bun.

## wrangler.jsonc

```jsonc
{
  "name": "app",
  "main": "server/dist/worker.js",
  "compatibility_date": "2026-11-01",
  "compatibility_flags": ["nodejs_compat"],
  "assets": {
    "directory": "client/dist",
    "not_found_handling": "single-page-application",
    "run_worker_first": ["/api/*"],
  },
  "d1_databases": [
    {
      "binding": "DB",
      "database_name": "app",
      "migrations_dir": "server/migrations",
    },
  ],
  "vars": { "NODE_ENV": "production" },
}
```

- `name`: lowercase letters, digits and dashes, at most 63; it starts the app's address.
- `compatibility_date`: today in UTC (`date -u +%F`) when first written, then fixed.
- `nodejs_compat` gives `node:` modules and fills `process.env` from `vars`.
- `d1_databases`: at most one, only for an app that keeps data, with no `database_id`; the publish makes the database and applies the migrations.
- Everything in `assets.directory` is public, so `main` and `migrations_dir` sit outside it.
- The publish reads only these fields and sets `NODE_ENV` to `production` itself.

## Build and entry

`server/package.json` gets:

```json
"build": "bun build src/worker.ts --target=browser --format=esm --external 'node:*' --external 'cloudflare:*' --define process.env.NODE_ENV='\"production\"' --sourcemap=linked --outdir dist"
```

Use `--outdir`; with `--outfile`, Bun writes the source map beside the source. The root `build` already runs every package's build.

```ts
// server/src/worker.ts
import { app } from "./app.ts";
import { useStorage } from "./store.ts";
import { d1Storage, type D1Database } from "./storage/d1.ts";

type Env = { DB: D1Database; NODE_ENV: string };

export default {
  fetch(request: Request, env: Env) {
    useStorage(d1Storage(env.DB));
    return app.fetch(request, env);
  },
};
```

## Bun and Node features on Workers

- `Bun.password`: PBKDF2 through `crypto.subtle` (SHA-256, random 16-byte salt kept with the hash, 100,000 iterations). Cloudflare's production runtime refuses more, though a local runtime accepts them.
- `Bun.file`, `Bun.write`, `node:fs`, `bun:sqlite`: D1. `node:fs` on Workers is in memory and lasts one request.
- `Bun.serve`, `serveStatic` from `hono/bun`: the exported `fetch` and `assets` serve instead.
- Work after the response: hand it to the request's `ctx.waitUntil`; timers do not outlive a request.
- `Bun.env`: `process.env`.
- JSON files imported as modules are bundled and work as they are.

## Limits

- Free plan, per request: 10 ms CPU (waiting on D1 is free), 128 MB memory, 50 calls to other services, 50 D1 queries. D1: 100 bound parameters per query, 2 MB per row.
- A temporary Cloudflare account: one D1 database up to 100 MB, at most 1,000 client files of 5 MiB each, and a workers.dev address only. Large images and videos stay out of `client/public`.

References: https://developers.cloudflare.com/workers/wrangler/configuration/, https://developers.cloudflare.com/workers/platform/limits/, https://developers.cloudflare.com/d1/platform/limits/, https://github.com/cloudflare/workerd/issues/1346
