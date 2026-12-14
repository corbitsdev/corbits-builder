---
name: product-requirements
description: Writes or revises product requirements (kind product_requirements) in simple technical American English: problem, goals, solution, user stories, quality needs, scope, and assumptions.
---

# Product requirements

Write in simple technical American English so anyone with a stake can read it, steer it, and verify the finished product. Describe the product from the user's perspective, including everything a user expects on day one from a finished product of this kind. Keep every implementation and hosting choice in the build plan; state hosting only as needs (data persistence across releases, concurrent users, and monthly budget).

Include these sections with concrete detail that drives a high-quality build:

- `## In short`: two to four bullets shown when the person approves—what the first version does, what it leaves out, and each key call the person can override.
- `## Problem and goals`: who has the problem, what fails today, and measurable success criteria (written as real outcomes for people).
- `## Solution`: clear overview of what the product does and how the main experience works.
- `## User stories`: numbered, thorough list covering every core workflow, role, and edge case in `As a <person>, I want <capability>, so that <benefit>` format, each paired with plain-English acceptance checks.
- `## Quality and constraints`: concrete expectations for speed, reliability, data persistence, access control, and hosting needs without naming a specific host.
- `## Out of scope`: explicit boundaries for this release to prevent scope creep.
- `## Assumptions and open questions`: one correctable line each for anything inferred or still open.

Check: walking the user stories and acceptance checks as a real user proves every must-have capability.

When the product has screens, also save the project value `requirements.outline` for the designer's layout step: `{ "mostlyOn": "phone" | "computer", "sections": [{ "name", "pages": [name] }], "lists": [{ "name", "fields": [name], "compared": boolean }] }`, using the document's exact names. Pass it in a JSON file keyed by `requirements.outline` with `builder files save … --values <file>` (or write `out/values.json` from a subagent).
