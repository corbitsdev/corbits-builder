# @corbits-builder/publish-contract

Owns the shared publish state contract across publish target plugins.

## Public surface

Exported from `src/publish.ts`:

- Project value keys and schemas: `PUBLISH_RELEASE`, `PUBLISH_HOLDING`, `PUBLISH_KEEP`, `PUBLISH_GO_AHEAD`, `PUBLISH_TAKE_DOWN`. The take-down value is a list, with one `PublishTakeDown` for each target.
- `APP_KIND`, the kind of the saved app's artifact, as `@corbits-builder/schemas` names it. A release's `version` is the version number of that artifact it published, so it compares with the artifact's own.
- Helpers: `recordedFor`, `takeDownStands`.

## Intent

Gives `plugins/publish` and target plugins one shared shape for releases, holdings, and take-downs. Prevents target plugins from importing each other.
