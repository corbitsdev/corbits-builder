---
name: web-app-starter
description: Turning the approved design into a working app on the web-app starter.
---

# Building on the web-app starter

The outcome is the design working as a real app: each screen of `.builder/index.html` at its own route, on real data, in the design's tokens. With no design, the kit's theme sets the look.

- Use as much of the starter as the app needs: an app with no accounts, shared data or secrets can be the client alone. Say which you chose in your reply.
- The person can watch the live app as you build, so get every screen showing early on sample data, then move each onto the API.
- Fetch `builder skills get stack-docs` (or read `.skills/stack-docs/SKILL.md`) for where each tool's docs start.
- Write a few high-signal tests for core user flows, data rules, and API boundaries; avoid low-value boilerplate unit tests or brittle snapshots.

Check each screen against its mockup with builder look, and use each flow end to end.
