# Publish plugin

Owns publish target selection, user go-ahead screens, and the live Publish tab.

## Actions

- `choose`: Lets the user pick among installed publish plans.
- `confirm`: Records user approval before publishing an app or update.
- `take-down`: Records user approval before removing a published app or server.
- `published`: The Publish tab tracks publish and take-down progress from active work origins, running plugin runs, and open screens. Its sidebar status names the current state and tone, and offers to publish changes when the saved app version differs from the recorded release.
- `ask`: Records a press in the Publish tab as `publish.asked` `{ for, at }` to publish or take the app down, and wakes the coordinator with an `ask` work origin.
- `kept` and `gone`: Clear a keep notice, a release or holding the person removed themselves, or the go-ahead of a publish that left nothing.

`src/removal.ts` says what publishing left outside the project, which the person reads before deleting it.

## Intent

Separates user consent and publish status from provider-specific deploy plugins.
