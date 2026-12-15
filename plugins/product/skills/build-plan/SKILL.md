---
name: build-plan
description: Writes or revises a build plan (kind build_plan) in simple technical American English: implementation decisions, vertical build order, high-signal testing strategy, estimate, and risks.
---

# Build plan

Write in simple technical American English so a person who writes no code can follow each decision and say "change that." The PRD owns what is built; this plan owns how it is built.

Include these sections with concrete detail that drives clean engineering:

- `## In short`: two to four bullets shown when the person approves—what it is built with, anything the person must supply or pay for, the first working slice they can try, and the biggest risk with its fallback.
- `## Implementation decisions`: major modules, interfaces, data models, stack, hosting with monthly cost, and outside services. Explain each choice and why in plain words, favoring existing code first and a small set of proven parts. Describe module boundaries and data shapes rather than brittle file-by-file listings.
- `## Build order`: numbered vertical slices, smallest working end-to-end slice first, stating what the person can see and try after each slice.
- `## Testing decisions`: high-signal verification strategy naming the core user flows, data rules, and module seams to test, plus the commands that prove them. Focus on real behavior and avoid low-value boilerplate unit tests or brittle snapshots.
- `## Estimate`: agent time and token cost, following the estimating skill.
- `## Risks and fallbacks`: each concrete risk paired with its fallback.

The coder's starters are `web-app` (browser client with an optional server) and `bare` (any other TypeScript project on Bun).

Check: every core user story in the product requirements is delivered by a build-order slice and covered by the testing strategy.
