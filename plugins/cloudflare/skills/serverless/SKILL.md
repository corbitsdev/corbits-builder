---
name: serverless
description: Making an app run on a serverless host, such as Cloudflare Workers, while it still runs on Bun for the live app.
---

# A serverless host

A serverless host runs the app per request, in many copies, with no disk, so nothing in memory or files lasts between requests. Sessions, counters, caches and queues live in the database or a signed cookie. The publish pack still holds.

The outcome is one Hono app with two entries over the same storage interface:

- `server/src/app.ts`: the Hono app and every `/api` route, moved from `index.ts`, ending with a JSON 404 for unknown `/api` paths. It imports only code both entries can run; the host's pack gives its skeleton.
- `server/src/index.ts`: the Bun entry for `stack.run` and `bun run start`. It picks file storage, seeds the demo account, calls `serveClient` and keeps `export default app`.
- `server/src/worker.ts`: the host's entry. It picks the host's database as storage and passes each request to `app.fetch`, importing only `app.ts` and that storage.
