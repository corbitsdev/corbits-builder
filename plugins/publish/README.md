# Publish plugin

Owns publish target selection, user go-ahead screens, and the live Publish status tab.

## Actions

- `choose`: Lets the user pick among installed publish plans.
- `confirm`: Records user approval before publishing an app or update.
- `take-down`: Records user approval before removing a published app or server.
- `published`, `kept`, and `gone`: Show live publish status and clear temporary keep notices.

## Intent

Separates user consent and publish status from provider-specific deploy plugins.
