---
name: digitalocean
description: Make, find or delete the person's server (droplet) at DigitalOcean through its API, renting exactly what they agreed to.
---

# DigitalOcean

## Outcome

One server in the person's account, of the size and region in `digitalocean.choice`, billed to its team at its price, recorded from the moment it exists, and open over ssh. A take-down leaves no server and no Builder key.

## Before renting

All three hold, or nothing is made: `.skills/digitalocean-deploy/ready.ts` prints READY; `GET /v2/account` gives `account.team.uuid` equal to the choice's `team.id` (otherwise the person signs in with the team that pays); and `GET /v2/sizes?per_page=200` gives the size a `price_monthly` equal to the choice's `monthly` (otherwise record `digitalocean.quote` `{ size, monthly }` so the person agrees to it on digitalocean account).

## Facts

The `digitalocean` credential takes DigitalOcean's paths, with `content-type: application/json` on a body. The `digitalocean-server` credential holds the server's ssh key.

**Find.** With an `id` in `digitalocean.server`, `GET /v2/droplets/<id>`; the public address is the `networks.v4` entry of type `public`. A 404 means it is gone: record `digitalocean.server`, `digitalocean.choice`, `publish.holding`, and a `digitalocean` `publish.release`, as `null`.

**Make** one server, when none is recorded:

1. `/key` on `digitalocean-server` gives `publicKey`; `POST /v2/account/keys` `{ name, public_key }` gives `ssh_key.id` (on 422 it exists; find it in `GET /v2/account/keys?per_page=200`).
2. `POST /v2/droplets` `{ name, region, size, "image": "ubuntu-24-04-x64", "ssh_keys": [<key id>], "tags": ["builder"] }`, named `builder-` plus 12 random lowercase letters and digits.
3. At once, write to out/values.json `digitalocean.server` `{ id, name, team, key }` and `publish.holding` `{ "target": "digitalocean", "place": "DigitalOcean", since, "costs": "$<monthly> a month" }`.
4. It turns `active` with a public IPv4 within a few minutes. Then `/bind` with `{ "host": <address> }`; `server_unreachable` means ssh is still starting. Add `address` to `digitalocean.server`, and publish with the deploy skill.

A server that never comes up stays recorded: it costs money until the person decides on publish take-down.

**Delete** only the server `digitalocean.server` names: `DELETE /v2/droplets/<id>` until `GET` answers 404, then `DELETE /v2/account/keys/<key>` and `DELETE` on `digitalocean-server`. Record `publish.release`, `publish.holding`, `digitalocean.server` and `digitalocean.choice` as `null`.

**Codes.** 401: the person signs in again on digitalocean account. 403 or 422 with a `message`: DigitalOcean's reason, such as a server limit; pass it on plainly.

**Report.** The server bills monthly at the agreed price until a take-down. A delete removes everything on it, including what people entered, and billing stops.
