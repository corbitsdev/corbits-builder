# @corbits-builder/publish-contract

Owns the shared publish state contract across publish target plugins.

## Public surface

Exported from `src/publish.ts`:

- Project value keys and schemas: `PUBLISH_RELEASE`, `PUBLISH_HOLDING`, `PUBLISH_KEEP`, `PUBLISH_TAKE_DOWN`.
- Helpers: `recordedFor`, `takeDownStands`.

## Intent

Gives `plugins/publish` and target plugins one shared shape for releases, holdings, and take-downs. Prevents target plugins from importing each other.
