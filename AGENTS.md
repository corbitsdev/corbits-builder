# Contributing to Corbits Builder

Corbits Builder is an app where a person talks to one coordinator that directs sandboxed specialists to build, write, or change what they ask for. Start with [README.md](README.md), [USER_MANUAL.md](USER_MANUAL.md), and [CONTRIBUTING.md](CONTRIBUTING.md).

The scripts in [CONTRIBUTING.md](CONTRIBUTING.md#making-a-change) and the [Corbits Triage policy](.corbits-triage.yml) enforce most code conventions. Run `bun run lint`, `bun run boundaries`, `bun run typecheck`, `bun run test`, and `bun run --cwd apps/web build-storybook` before saying the tree passes.

Follow these conventions on every change:

- Keep each specialist inside its own folder under `plugins/`: its manifest, prompts, actions, screens, skills, starters, and themes.
- The host names no plugin. Code in `apps/` and `packages/` never imports a plugin directly or tests for a plugin handle (tests and stories may load plugins as fixtures). Read plugin metadata through `apps/server/src/plugin-host/`.
- A plugin imports `@corbits-builder/plugin`, `@corbits-builder/plugin-ui`, `@corbits-builder/schemas`, and shared packages. It never imports `apps/server`, `apps/web`, or another plugin (`bun run boundaries` enforces this).
- Anything shown to the person for a decision is a screen action whose answer is recorded by the server's answers route. Never have an agent report a person's decision.
- Extend the existing module, package, API, or component before adding one that overlaps it.
- User-visible wording lives in configuration: `apps/server/src/projects/wording.ts` for the server and `apps/web/src/config/` for the interface.
- Secrets stay out of responses, logs, documents, and prompts. The interface shows only whether a secret is set.
- Conventional Commits (`<type>(<scope>): <description>`), one logical change per commit and per pull request.
- Comments explain why, not what the code already says.
- Prompts describe the task and the domain. Turn order, reply termination, and loop detection belong to the runtime loop.
