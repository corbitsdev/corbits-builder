# Server plugin

Owns the self-hosted server publish target, SSH connect screen, and `publish-to-server` plan.

## Actions

- `connect`: Gives the user Builder's SSH key and verifies access to their server.
- `publish`: Prepares the server, deploys the saved app, and verifies the live address.
- `remove`: Removes the deployed app from the server after user approval.

## Intent

Lets users deploy apps to an Ubuntu or Debian server they already rent. Records release state through `@corbits-builder/publish-contract`.
