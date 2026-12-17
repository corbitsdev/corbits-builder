---
name: build-plan
description: Writes or revises build_plan in plain American English with architecture, stack, storage, data model, routes, build slices, verification, estimate, and risks.
---

# Build plan

The engineering recipe the person approves once and the coder follows without guessing. The requirements own what gets built; this plan owns how.

## Rules

- Write in plain American English: active voice, short sentences, zero contractions. Keep it shareable: never mention `.inputs/`, `builder` commands, or "the person". Cite `US-n` and `AC-n` instead of repeating them.
- Reuse existing code first and honor any stack the person named. Otherwise use the `web-app` starter (`createStore`, Hono, React, shared `zod` schemas), with `bun:sqlite` under `server/data/` only for relational queries, or `bare` for other TypeScript projects.
- Add packages only when the requirements need them, with pinned versions and any `@types/*`.
- Hash passwords. Keep keys and secrets in environment variables or encrypted storage, never in client code or logs.

## Sections, in order

```markdown
## In short

- Two or three one-line bullets: stack and monthly cost, credentials needed, first working slice, top risk and fallback. **Bold the words that carry the meaning.**

## Architecture and stack

Starter, frameworks, storage, hosting with monthly cost, outside services. Extra packages with version and purpose, or "None".

## Data model and interfaces

Each store or table with exact fields. API routes, client routes, or commands.

## Build order

1. **Slice**: files, `US-n` delivered. Exit: one checkable result.

## Verification plan

Typecheck, build, and a walk through each key user flow in the running app.

- [ ] **Flow (AC-1, AC-2)**: what someone does and what they see.

## Estimate

Time, token, and cost range from the `estimating` skill.

## Risks and fallbacks

- **Risk**: its fallback.
```

Start with the smallest slice that works end to end. On `web-app`, show labeled sample data early and remove it once real `/api` routes work. Give every `US-n` a slice.
