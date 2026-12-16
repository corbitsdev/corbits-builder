---
name: product-requirements
description: Writes or revises product_requirements in plain American English with summary, goals, users, screens, stories, acceptance checks, hosting needs, and scope.
---

# Product requirements

## Why this document exists

This document is the product contract the person approves before design or build starts. It aligns the person, designer, and coder on what version one delivers without locking technical implementation.

## Writing rules

Write in plain American English as the product owner, producing clean exportable documentation ready to share with a team. Use active voice, short sentences, and zero contractions. Never mention internal Builder workspace paths (`.inputs/`), CLI tools, or `"the person"` inside the document.

Start from the user request and filed project documents. Specify what a person expects on day one: exact fields, actions, empty states, error states, and access rules.

Never mention any tech stack, framework, database, styling library, container tool, or hosting provider in `product_requirements`. Never write SQLite, Postgres, React, Express, Tailwind, Docker, Cloudflare, or server frameworks. Put all technical stack, storage, and hosting vendor choices in `build_plan`.

Never invent unstated headcounts, reader counts, SLAs, or budgets as hard facts. Tag every assumed number with `[Assumed]` inline and list it under `## Out of scope and assumptions` so the person can override it.

Read `reference/exemplar.md` (`.skills/product-requirements/reference/exemplar.md`) in full before drafting. Match its structure, tone, and level of detail.

## Sections, in order

1. `## In short`: Write two to three one-line bullets for the approval card. State what version one does, what it leaves out, and key choices the person can override. **Bold the words that carry the meaning.** Omit document boilerplate and story counts.
2. `## Problem and goals`: Name who has the problem, what fails today, and measurable success outcomes in their words. If a problem brief is filed, state its conclusion in one line and cite it.
3. `## Users and access`: List each user role, its expected count (tagged `[Assumed]` if unstated), what it does, and which data it may view or edit. State sign-in and permission boundaries clearly.
4. `## Core experience and screens`: List every screen with exact fields, primary actions, empty state, and error states. For non-screen products, list each command, endpoint, or file format with options, outputs, and errors.
5. `## User stories and acceptance criteria`: Write numbered stories (`US-1`, `US-2`) using `As a <person>, I want <capability>, so that <benefit>`. Cover every core workflow, role, and edge case. Follow with numbered acceptance criteria (`AC-1`, `AC-2`) citing the `US-n` each proves. Keep every `AC-n` atomic and testable: one observable behavior per criterion, including key failure or duplicate-action edge cases.
6. `## Quality and hosting needs`: Set concrete targets for speed, reliability, accessibility (WCAG 2.1 AA), privacy, and security. Express hosting only as product needs: data persistence across releases, concurrent users, uptime needs, monthly budget, and required outside accounts. Tag any unstated numbers `[Assumed]` and name zero tech or vendors.
7. `## Out of scope and assumptions`: List explicit exclusions for this release with short reasons. Follow with one correctable line for every `[Assumed]` figure, scope assumption, or open question so the person can override it.

## Layout outline value

When the product has screens, save `requirements.outline` for the designer layout step. Use exact screen and field names from this document:

```json
{
  "requirements.outline": {
    "mostlyOn": "computer",
    "sections": [{ "name": "Tasks", "pages": ["Board", "Archive"] }],
    "lists": [
      { "name": "Tasks", "fields": ["Title", "Status"], "compared": true }
    ]
  }
}
```

Use `"phone"` or `"computer"` for `mostlyOn`, and add no other keys. Set `compared` to `true` when people filter or compare records, and `false` when they open one at a time. Save via `builder files save … --values <file>`, or write `out/values.json` from a subagent.

## Check before saving

- Zero framework, database, language, or hosting provider names appear anywhere in the document.
- Every unstated headcount, reader count, SLA, or budget is tagged `[Assumed]` and listed under `## Out of scope and assumptions`.
- Every screen lists exact fields, primary actions, empty state, and error states.
- Every `AC-n` is atomic, testable, and maps to a numbered `US-n`, covering core flows and key failure or duplicate-action edge cases.
