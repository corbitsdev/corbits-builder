# @corbits-builder/plugin

Owns the plugin SDK contract for manifests, surfaces, directors, intents, and UI slots.

## Public surface

Exports from `src/`:

- Definitions: `definePlugin`, `definePlan`, `defineSurface` (`Surface`, `isSurface`), `defineDirector` (`Director`, `isDirector`), `defineIntent` (`Intent`, `isIntent`, `bindIntents`).
- Removal: `defineRemoval` (`Removal`), the module a manifest names as `removal` when the plugin can leave something outside the project. Its `preRemovalCheck` reads recorded state (`RemovalRead`) and returns safe or the blockers the person sees before deleting; `preRemovalResult` makes that answer from a list. A blocker may name the director action that clears it, one blocker per action, with a short `title` for that step in the plan panel ("Take down from Cloudflare"). When such an action needs the person's go-ahead, `approval` gives it: `onApprove` returns the values to save when the person starts the removal, `onCancel` those that withdraw it, and `writes` names them all. They must be values of the plugin's own, which agents then cannot set. `onApprove` must leave the blockers as the person read them, or the removal is not started.
- UI contracts: `UiSlot`, `surfacePlacement`, `SurfaceStatus`, `SurfaceStatusIcon`.
- Project reads: `ProjectRead`, which a surface's `state` and an intent's `run` read: values, settings, facts, the plan, runs as `RunRead`, plan steps as `PlanStepRead`, and the project's saved artifacts as `ArtifactRead` (id, kind, version, when filed, approved version), without their content. `coordinator.working` says the coordinator has a waking message it has not finished with; `coordinator.on` lists the active plugin action origins for running coordinator or specialist work.
- Surface status: a stateful surface in a main-pane slot (`stage`, `canvas`, `corner`, `rail`) may declare `status`, where it stands in a word or two: a `label` that names its subject as well as where it stands ("Export failed"), an `icon` (`SurfaceStatusIcon`: `upload`, `sync`, `check`, `alert`, `off`, which the host draws), and a `tone` from `neutral` to `failed`. The host decides where it shows, the same for every plugin: every shown main-pane surface has a row in the project sidebar's Live group, with its status, or its tab label without one.
- Pane surfaces: a surface in a main-pane slot draws on a page the host lays out under the room's close button and over its prompt box; it lays that page out with `@corbits-builder/plugin-ui/page` (flow by default, `PageBounded`, and the `PageTop`, `PageFoot` and `PageAside` layers), never with the room's own measures.
- Corner surfaces: a surface in the `corner` slot (`surfacePlacement(...).topRight`) also gets a button at the room's top right, which shows its status the way its sidebar row does and opens the surface.
- Subpaths: `./settings`; `./testing` for tests, with `fakeProjectRead`.

## Intent

Defines everything a plugin declares without importing host code. Keeps `plugins/*` decoupled from `apps/server` and `apps/web`.
