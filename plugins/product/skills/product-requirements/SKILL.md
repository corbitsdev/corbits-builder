---
name: product-requirements
description: Writes or revises product_requirements in plain American English with summary, goals, users, screens, stories, acceptance checks, hosting needs, and scope.
---

# Product requirements

The contract the person approves before design or build: what version one delivers, not how it is built.

## Rules

- Write as the product owner in plain American English: active voice, short sentences, zero contractions. Keep it shareable: never mention `.inputs/`, CLI tools, or "the person".
- Name zero tech: no framework, database, language, styling library, container tool, or hosting provider. Those go in `build_plan`.
- Tag every number nobody stated `[Assumed]` and list it in the last section.

## Sections, in order

```markdown
## In short

- Two or three one-line bullets: what version one does, what it leaves out, choices to override. **Bold the words that carry the meaning.**

## Problem and goals

Who has the problem, what fails today, measurable success. Cite a filed problem brief in one line.

## Users and access

- **Role (count)**: what they do, view, and edit, and how they sign in.

## Core experience and screens

- **Screen**: exact fields. Actions. Empty state. Error states.

## User stories and acceptance criteria

- **US-1**: As a <role>, I want <capability>, so that <benefit>.
- **AC-1 (US-1)**: One action and its one observable result.

## Quality and hosting needs

Targets for speed, reliability, WCAG 2.1 AA, privacy, and security. Hosting as needs: data kept across releases, concurrent users, uptime, monthly budget, outside accounts.

## Out of scope and assumptions

- Each exclusion and why, then one correctable line per assumption or open question.
```

Without screens, list each command, endpoint, or file format with its options, outputs, and errors. Cover every role and core flow with a story, and every story with criteria, including key failures and repeated actions.

## Layout outline value

When the product has screens, save `requirements.outline` with this document's exact screen and field names:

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

`mostlyOn` is `"phone"` or `"computer"`. `lists` is for records that people add and open, such as orders or tasks. Controls and settings are not records. If the app has no records, save `"lists": []`. `compared` is `true` when people filter or compare records, `false` when they open one at a time. Add no other keys. Save with `builder files save … --values <file>`, or write `out/values.json` from a subagent.
