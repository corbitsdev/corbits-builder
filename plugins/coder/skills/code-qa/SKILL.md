---
name: code-qa
description: Engineering craft checklist to run before handing off app code.
---

# Code QA

Run this checklist before handing off any build or change.

## Structure and boundaries

- Keep functions flat. Use early returns for guard clauses and error paths.
- Validate all external inputs and API boundaries with schemas instead of type casts.
- Delete dead code, unused imports, placeholder stubs, and TODO comments.
- Keep comments focused on why, not what the code already states.

## Error handling

- Handle every failure path explicitly. Never swallow errors silently.
- Surface actionable error states in the UI when requests or validations fail.
- Return clear HTTP status codes and structured error messages from API routes.

## Tests

- Write high-signal tests covering core user flows, domain rules, and API boundaries.
- Skip boilerplate unit tests and brittle snapshot tests.

## Verification before handoff

- Run `typecheck` and fix every type error.
- Run `build` and verify a clean production bundle.
- Verify the running app end to end on real data before replying.
