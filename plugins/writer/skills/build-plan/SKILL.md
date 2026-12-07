---
name: build-plan
description: Write a concrete, first-principles build plan that a coding agent can execute cleanly without reopening product or architecture decisions.
---

# Build Plan

Write a direct, actionable engineering plan grounded in the filed product brief, design mockup, and starter workspace. Keep it crisp and specific so the coder builds the real application immediately with zero throwaway work.

Include only these five sections:

1. `## In short`: Two plain sentences summarizing the stack, storage, and build approach.
2. `## Packages`: Name the stack from the project starter (or the person's requested stack). List any additional npm packages to install beyond the starter as bullets starting with the backticked package name (for example `- \`package-name\` — reason`), or write `None.` when no extra packages are needed.
3. `## Architecture & Files`: Name the concrete files, server routes/endpoints, persistent storage schema, shared types, and client views that deliver the product brief and match `.builder/designs/index.html`.
4. `## Build Order`: List ordered, small vertical slices where each step produces working code. Wire persistent storage, server endpoints, and UI together directly (never build throwaway sample-data pages only to rewrite them later).
5. `## Verification Checklist`: A Markdown task list (`- [ ] `) covering every core workflow and edge case from the product brief. Specify how each item is proven using `check-stack`, `check-app`, and end-to-end API tests against the real server.

Guidelines:

- Reference concrete files, routes, tables, and UI flows rather than abstract requirement codes.
- Match the approved visual design's layout, interactions, and tokens directly.
- Keep the entire plan practical, specific, and scannable (under 600 words).
