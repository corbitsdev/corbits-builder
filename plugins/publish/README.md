# Publish plugin

Owns publish target selection, user go-ahead screens, and the live Publish tab.

## Actions

- `choose`: Lets the user pick among installed publish plans.
- `confirm`: Records user approval before publishing an app or update.
- `take-down`: Records user approval before removing a published app or server.
- `published`: The Publish tab, which follows publishing through its states once the project has an app and a publish plan is offered. Its status names the state, with a tone for how much it asks of the person, in its row in the project sidebar; it offers to publish changes once the saved app's version differs from the release's. The tab counts the project busy while the coordinator works, a run is at work, or a run completed or failed since the coordinator last settled, so it shows no pause between one step of a publish and the next.
- `ask`: Records a press in the Publish tab, as `publish.asked` `{ for, at }`, to publish or take the app down, and wakes the coordinator to do it. The tab shows the work under way from the press until the coordinator next settles.
- `kept` and `gone`: Clear a keep notice, or a release or holding the person removed themselves.

## Intent

Separates user consent and publish status from provider-specific deploy plugins.
