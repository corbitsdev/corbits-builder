# @corbits-builder/plan

Owns plan readers and plan state rules.

## Public surface

Exported from `src/index.ts`:

- Readers: `actionSteps`, `stepIds`, `stepsForAction`, `readyPlanGroups`, `isDeclined`, `awaitsGoAhead`.
- State rules: `isSkipped`, `canDrop`.

## Connection

Depends only on `@corbits-builder/schemas` (specifically `plan` shapes). `apps/server`, `@corbits-builder/plugin`, and `apps/web` share these rules so every layer reads plans identically. `bun run boundaries` enforces this boundary.
