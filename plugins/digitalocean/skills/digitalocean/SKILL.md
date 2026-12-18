---
name: digitalocean
description: Make, find or delete the person's server (droplet) at DigitalOcean with the provided server.js, renting exactly what they agreed to.
---

# DigitalOcean

## Outcome

One server in the person's account, of the size and region in `digitalocean.choice`, billed to its team at its price, recorded from the moment it exists, and open over ssh. A take-down leaves no server and no Builder key.

## Before renting

`.skills/digitalocean-deploy/ready.ts` prints READY. Without it nothing is made. `server.js` checks the rest itself: the sign-in's team is the one in the choice, the account can create servers, and the live price of the size is the choice's `monthly`.

## Run it

`server.js` makes, looks at and deletes the server. It does every DigitalOcean call, the server key and the project values itself, so do none of them by hand.

```
bun .skills/digitalocean/server.js <create|status|remove> \
  --digitalocean <the url your Credentials note gives for digitalocean> \
  --server <the url it gives for digitalocean-server> \
  --values '<the project values you were given, as one JSON object keyed by name>'
```

- `create` makes the server if none is recorded, waits until it is up with an address and Builder's key works on it, then answers `{"ok":true,"address":"<ipv4>","made":true}`. If the server is already up it answers `"made":false`. It takes up to nine minutes; wait for it.
- `status` answers `{"ok":true,"state":"none"|"starting"|"running"|"off"}` and the address when there is one.
- `remove` deletes only the server `digitalocean.server` names, once the person's go-ahead to take it down stands, then forgets Builder's key and clears the project's record of it.

It prints one line of JSON and exits 0 for `ok` and 1 for a failure. It writes `digitalocean.server`, `digitalocean.choice`, `digitalocean.quote`, `publish.holding` and `publish.release` to `out/values.json` as it goes; do not edit those yourself. After `create` answers ok, publish with the deploy skill to the `address` it gives.

## Codes

A failure is `{"ok":false,"code":"<code>", ...}`. Say what it means in plain words; never guess at more.

- `signed_out`: the person signs in again on digitalocean account.
- `team_changed`, `team_unknown`: the sign-in reaches another team than the one that pays; the person signs in with the right one on digitalocean account.
- `no_choice`, `price_changed`, `size_unavailable`: the person chooses again on digitalocean account. A changed price is shown there.
- `account_locked`, `create_refused`, `provider_refused`: DigitalOcean refused; pass its `message` on plainly.
- `too_many_tries`: three servers were made for this choice and none came up; the person chooses again before another is made.
- `server_slow`: the server did not come up in time and was deleted. Try again once.
- `server_gone`: the recorded server no longer exists at DigitalOcean; its record is cleared. The person chooses again.
- `key_lost`, `key_taken`, `address_differs`, `not_ours`, `not_removed_yet`, `builder_unavailable`, `provider_unavailable`: stop and tell the person what the code says. Do not delete anything at DigitalOcean by hand: `not_removed_yet` and `address_differs` mean a server may still exist and cost money.
- `not_agreed`: the person has not agreed to take the server down.

## Report

The server bills monthly at the agreed price until a take-down. A delete removes everything on it, including what people entered, and billing stops. A server that never comes up stays recorded when `create` could not delete it: it costs money until the person decides on publish take-down.
