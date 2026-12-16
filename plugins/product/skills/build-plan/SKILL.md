---
name: build-plan
description: Writes or revises build_plan in plain American English with architecture, stack, storage, data model, routes, build slices, verification, estimate, and risks.
---

# Build plan

## Why this document exists

This document is the concrete engineering recipe the person approves once and the coder executes without guessing. The PRD owns what gets built; this plan owns how it gets built.

## Writing and engineering rules

Write in plain American English as clean, exportable documentation ready to share with a team. Use active voice, short sentences, and zero contractions. Never mention internal Builder workspace paths (`.inputs/`), Builder CLI tools (`builder look`, `builder preview`), or `"the person"` inside the document. A non-coder must follow every choice, and a coder must execute without guessing. Cite PRD items by ID (`US-n`, `AC-n`) instead of repeating PRD prose.

Put all tech stack, framework, database, storage, package, and hosting choices here. Reuse existing project code first and honor any stack the person named.

Default to `web-app` starter simplicity (`createStore` + Hono + React with Vite and shared `zod` schemas) unless the PRD explicitly requires relational queries (`bun:sqlite` under `server/data/`). Use `bare` for non-web TypeScript projects on Bun. Do not add heavy auth libraries or extra packages unless the PRD needs them.

Whenever extra packages are added, pin exact versions and include every required `@types/*` package.

Security rule: keep passwords hashed and store API keys, credentials, and webhook secrets in environment variables or encrypted storage. Never place secrets in plaintext client code or logs.

Every `bun:sqlite` or JSON store must accept an injectable path (including `:memory:` or a temp directory) for isolated tests. Coerce SQLite `0`/`1` integer columns to booleans before parsing rows with shared `zod` schemas.

Read `reference/exemplar.md` (`.skills/build-plan/reference/exemplar.md`) in full before drafting. Match its structure, tone, and level of detail.

## Sections, in order

1. `## In short`: Write two to three one-line bullets for the approval card. State the stack and monthly cost, required user credentials, first working slice, and top risk with fallback. **Bold the words that carry the meaning.**
2. `## Architecture and stack`: Name the starter, frameworks, storage, hosting target with monthly cost, and outside services. List extra packages beyond the starter with exact names, pinned versions, needed `@types/*` packages, and purpose. Write "None" if none are needed.
3. `## Data model and interfaces`: Define concrete stores, tables, or `zod` schemas with exact fields and secret-handling boundaries. List API routes, client routes, CLI commands, or module seams and their data flow.
4. `## Build order`: List numbered vertical slices from smallest working end-to-end slice to finished app. Name concrete files, delivered `US-n` IDs, and a checkable exit per slice. On `web-app`, keep labeled sample data until the final API-wiring slice, then remove it once real `/api` routes work.
5. `## Verification plan`: Name focused tests for core user flows, data rules, and API seams. Require every test to use a fresh `:memory:` or temp-dir store in `beforeEach` and never touch live `server/data/`. List real check commands (`bun run typecheck`, `bun run build`, `bun test`) plus visual checks at desktop (`1280x800`) and phone (`390x844`) widths in light and dark mode. End with a `- [ ] AC-n:` checklist mapping every PRD criterion to its test or check.
6. `## Estimate`: Follow the `estimating` skill. List `per-slice minutes` and verify their exact sum equals the stated total range. Show `minutes × tokens/min = total tokens` and per-million token rate arithmetic so anyone can verify the cost range.
7. `## Risks and fallbacks`: Pair each concrete technical, data, or integration risk with its fallback.

## Check before saving

- Every stack, storage, hosting, and pinned package choice (including `@types/*`) is explicit and justified.
- Secrets stay in environment variables or encrypted storage, never plaintext client code.
- Every core user story in the PRD maps to a build-order slice, and sample data is removed once `/api` routes work.
- Every PRD acceptance criterion (`AC-n`) has a verification checklist line, isolated test plan, and real check command.
- Per-slice minutes sum exactly to the total time range, and token and cost arithmetic checks out.
