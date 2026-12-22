---
name: digitalocean-deploy
description: Publish, check or take down the project's app on a DigitalOcean Ubuntu droplet over ssh, keeping people's data and the last working release.
---

# Publishing to a DigitalOcean droplet over ssh

## Outcome

The server runs the saved version on port 80 at `http://<address>/`, with what people entered kept across publishes. A release that fails to start gives way to the previous one.

## How to check

- Before touching the server: `bun .skills/digitalocean-deploy/ready.ts .inputs/app '<stack.production as JSON>'` prints READY once a copy installs, builds, starts and answers here. NOT READY means the app needs a change; reply with what it printed.
- After the switch: `ssh -F ~/.host/ssh/config <name> 'sh -s' -- <saved version> http://<address>/ < .skills/digitalocean-deploy/live.sh` prints LIVE when the running release is the saved version and the address answers. Then open the address as the person would. If only the address fails, a firewall blocks port 80. The same check answers whether the app is up.

## Facts

`stack.production`: `install`, `build` and `start` run from the app's root; `port` names the variable the app listens on; `data` lists the folders holding what people entered.

Layout, which live.sh reads:

```
/srv/builder/bun/                  Bun (BUN_INSTALL, https://bun.sh/install)
/srv/builder/releases/<UTC time>/  one per publish, version in .builder-version
/srv/builder/current               symlink to the running release
/srv/builder/data/<folder>/        data, symlinked into each release
/srv/builder/snapshots/<UTC time>/ data/ before each switch
/srv/builder/home/                 the app user's home
```

**First publish.** Debian or Ubuntu only. Install `curl unzip ca-certificates` and Bun; add a system user `builder-app` owning `data/`, `home/` and the releases. A systemd unit `builder-app` runs `start` as that user in `/srv/builder/current` with `NODE_ENV=production`, `<port>=80`, `HOME=/srv/builder/home`, Bun on `PATH`, `CAP_NET_BIND_SERVICE` and `Restart=on-failure`. Open 80/tcp if `ufw` is active.

**Each publish.**

1. Copy the app into a new release without `node_modules`, `.git`, `dist` or the data folders (from macOS, `COPYFILE_DISABLE=1 tar --no-xattrs`), and write `.builder-version`.
2. Seed each missing `data/<folder>` from the release, then symlink the release's folder to it.
3. Run `install` and `build` as `builder-app`; on failure, delete the release and report it.
4. Stop the service, snapshot `data/`, point `current` at the release, start it.
5. If `http://127.0.0.1/` gives no status below 500 within a minute, restore the snapshot and previous release, and report the end of `journalctl -u builder-app`.
6. Keep the three newest releases and snapshots.

**Take down, keeping the server.** `systemctl disable --now builder-app` and remove `current`; the data stays for a later publish.

**Record** in out/values.json: `publish.release` as `{ target, "url": "http://<address>/", version, at }` with the target your prompt names and `version` the saved app's version as the number your prompt gives, or `null` after a take-down.

**Report** in out/document.md: the address as a link; that plain http waits for https before passwords or payments; for an app with sign-in, to make their own account first and change any demo account. After a take-down that keeps the server, their provider bills for it until they cancel.
