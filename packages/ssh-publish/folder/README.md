# Publishing to your own server

This folder publishes the app to a Debian or Ubuntu server over SSH, the way Builder does. It works
from any Mac or Linux computer. Builder rewrites these files each time it publishes, so keep your
own settings in `.env`.

## Publish

    sh publish.sh

You need `ssh`, `tar`, `curl` and `unzip`, and an SSH key that signs in to the server as root.

The first run sets up the server: a user for the app, its folders, the Bun runtime and a service
that starts the app when the server starts. It downloads Bun to your computer first and checks it
against `bun.pins`. Then it installs, builds and starts the app, which answers at the server's
address on port 80. Running it again when nothing changed does nothing.

- `sh publish.sh status` says whether the app is running.
- `sh publish.sh unpublish` takes the app down and keeps its data.

## A server Builder rented

That server has Builder's key on it, not yours. To add yours, print your public key with
`cat ~/.ssh/id_ed25519.pub`. Then open the server's console at your provider and run this, with
the key between the quotes:

    echo "your public key" >> /root/.ssh/authorized_keys

Taking the app down does not delete the server. It costs money until you delete it at your
provider.

## Settings

`settings` holds what Builder last published with: the server, the app's id, and how the app
installs, builds and starts. To change one, such as the server, put it in `.env` beside it. `.env`
wins.

## Your data

What people entered stays on the server, outside every release. A copy is kept from just before
each release, and taking the app down keeps it too. A server that holds another app is never
changed.

## When it stops

The last lines it prints are `code=` and the app's address as `url=`.

- **not_publishable**: a setting is missing from `settings` and `.env`.
- **unreachable**: the server did not answer or did not accept your key. Check that `ssh` can sign
  in.
- **unsupported_os**: the server needs Debian 11 or later, or Ubuntu 20.04 or later, with systemd,
  on an x86_64 or aarch64 processor.
- **other_app_present**: the server holds another app. One server holds one app.
- **port_80_taken**: another program, such as a web server, already uses port 80.
- **disk_full**: the server has too little disk to build the app or copy its data.
- **busy**: another publish or take-down is running. Try again in a few minutes.
- **runtime_download_failed**: Bun did not download, or did not match `bun.pins`. Try again.
- **app_not_built**: the install or build failed. `step` says which, and the end of its output is
  shown. The version published before still runs.
- **build_timed_out**: the install or build ran too long and was stopped. Nothing changed.
- **did_not_start**: the new version did not answer. `rolled_back` says whether the old version is
  back (`yes`), did not answer either (`no`), or there was none (`none`).
- **rollback_failed**: the new version did not start and the data could not be put back. The data
  is still on the server, and the app needs fixing by hand.
- **unreachable_from_outside**: the app runs but the internet cannot reach it. Allow incoming
  traffic on port 80 in your provider's firewall.
- **invalid_parameter**: a setting has the wrong shape, such as a port variable that is not in
  capitals.
- **unexpected**: the server gave an answer it should not have, or the app could not be packed.
  `step` says where, when the server names it.
