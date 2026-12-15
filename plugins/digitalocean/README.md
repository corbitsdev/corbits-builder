# DigitalOcean plugin

Owns the DigitalOcean publish target, server selection screen, and `publish-to-digitalocean` plan.

## Actions

- `account`: Lets the user pick a server size and region, then sign in.
- `publish`: Provisions a DigitalOcean server, deploys the app, and verifies the address.
- `remove`: Deletes the DigitalOcean server after user approval.

## Intent

Lets users host apps on a dedicated server inside their own DigitalOcean account. Records release and holding state through `@corbits-builder/publish-contract`.
