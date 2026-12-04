# Publishing to your own server

Builder publishes this app to a Debian or Ubuntu server you rent. This folder does the same from
any Mac or Linux computer, without Builder. Builder rewrites its files here each time it publishes,
so keep your own settings in `.env`.

## Publish

From anywhere, run `publish.sh` in this folder:

    sh publish.sh

It needs `ssh`, `tar`, `curl` and `unzip` on your computer, and signs in to the server as root with
your own SSH key.

A server Builder rented for you has Builder's key on it, not yours. To add yours, print your public
key with `cat ~/.ssh/id_ed25519.pub`, open the server's console at your provider, and run this
there with the key between the quotes:

    echo "your public key" >> /root/.ssh/authorized_keys

The first time, it readies the server with a user for the app, its folders, the Bun runtime and a
service that starts the app when the server starts. Bun is fetched to your computer and checked
against the build pinned in `bun.pins`. Then it installs, builds and starts the app, which answers
at the server's address on port 80. Running it again when nothing changed does nothing.

`sh publish.sh status` says whether the app runs there, and `sh publish.sh unpublish` takes it
down. Taking it down does not delete the server, so a server Builder rented for you costs money
until you delete it at your provider.

## Settings

`settings` holds what Builder last published the app with: the server, the id the server marks the
app with, and how the app installs, builds and starts. To change one, such as the server, put it in
`.env` beside it; `.env` wins.

## What a publish never touches

What people entered stays on the server in the app's data folders, outside every release, and a copy
is kept from just before each release. Taking the app down keeps it too. A server that holds another
app's id is never changed, and nothing else on the server is.

## When it stops

The last lines it prints end with `code=` and the app's address as `url=`.

- **not_publishable**: a setting it needs is missing from `settings` and `.env`.
- **unreachable**: the server did not answer, or did not let your key in. Check it runs and that you
  can sign in with `ssh`.
- **unsupported_os**: the server is not Debian 11 or later or Ubuntu 20.04 or later with systemd, on
  an x86_64 or aarch64 processor.
- **other_app_present**: the server holds another app. One server holds one app.
- **port_80_taken**: another program, such as a web server, already answers on port 80.
- **disk_full**: the server has too little disk to build the app or copy what people entered.
- **busy**: another publish or take-down is under way. Try again in a few minutes.
- **runtime_download_failed**: Bun could not be fetched, or it was not the pinned build. Try again.
- **app_not_built**: the app did not install or build; `step` says which, and the end of what it
  printed is shown. Whatever was published before still runs.
- **build_timed_out**: the install or build ran too long and was stopped. Nothing changed.
- **did_not_start**: the new version did not answer. `rolled_back` says whether the version before
  is back (`yes`), did not answer either (`no`) or there was none (`none`).
- **rollback_failed**: the new version did not start and what people entered could not be put back
  as it was. It is kept on the server; the app needs attention.
- **unreachable_from_outside**: the app runs, but the internet cannot reach it. Allow incoming
  traffic on port 80 in your provider's firewall.
- **invalid_parameter**: a setting is not in the shape the server takes, such as a port variable
  that is not in capitals.
- **unexpected**: the server answered in a way it should not have, or the app could not be packed;
  `step` says where when the server names it.
