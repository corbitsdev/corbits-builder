# @corbits-builder/ai

Owns inference adapters, model catalogs, agent loops, compaction, and web search wiring.

## Public surface

Subpath exports from `src/`:

- Core runtime: `index`, `agent`, `compaction`, `tools`.
- Models and providers: `adapters`, `catalog`, `families`, `models`, `search`.

## Intent

Keeps provider details and loop controls behind one shared package. `apps/server` uses this package to run the coordinator and child director agents.
